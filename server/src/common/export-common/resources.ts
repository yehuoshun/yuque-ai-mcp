/**
 * export-common/resources — 资源引用提取与受限下载
 *
 * 从 body_html 提取图片/附件引用（确定性文件名映射），并发下载到本地：
 * 仅允许语雀可信域名、不携带任何凭据、独占创建不覆盖、50MB 上限流式校验。
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { fetchWithRetry } from "../api-client.js";
import { sanitizeFilename } from "./markdown.js";

export interface ResourceRef {
  url: string;
  localPath: string;
  type: "image" | "attachment";
}

/** 从 body_html 中提取所有资源引用。localPath 为相对于 outputDir 的路径（如 images/foo.png） */
export function extractResources(bodyHtml: string): ResourceRef[] {
  const resources: ResourceRef[] = [];
  const seen = new Set<string>();
  const usedPaths = new Map<string, string>();

  // 提取 <img src="...">
  const imgRegex = /<img[^>]+src="([^"]+)"/gi;
  let match;
  while ((match = imgRegex.exec(bodyHtml)) !== null) {
    const url = match[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const name = urlToFilename(url, usedPaths);
    resources.push({ url, localPath: join("images", name), type: "image" });
  }

  // 提取 Markdown 图片 ![](url)
  const mdImgRegex = /!\[.*?\]\(([^)]+)\)/g;
  while ((match = mdImgRegex.exec(bodyHtml)) !== null) {
    const url = match[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const name = urlToFilename(url, usedPaths);
    resources.push({ url, localPath: join("images", name), type: "image" });
  }

  return resources;
}

/** URL → 清理后的稳定文件名；完整 URL 摘要避免 query/basename 碰撞。 */
function urlToFilename(url: string, usedPaths: Map<string, string>): string {
  const digest = createHash("sha256").update(url).digest("hex");
  let base = "file";
  try {
    base = new URL(url).pathname.split("/").pop() || "file";
  } catch {
    // 非法 URL 后续会被下载白名单拒绝，仍生成确定性、安全的映射。
  }
  const clean = sanitizeFilename(base);
  const extension = extname(clean);
  const stem = extension ? clean.slice(0, -extension.length) : clean;
  let name = `${stem || "file"}-${digest.slice(0, 16)}${extension}`;
  // 极短摘要碰撞时扩为完整 SHA256，保证不同 URL 不共享目的路径。
  if (usedPaths.has(name) && usedPaths.get(name) !== url) {
    name = `${stem || "file"}-${digest}${extension}`;
  }
  if (usedPaths.has(name) && usedPaths.get(name) !== url) {
    throw new Error(`资源 URL 的文件名映射冲突: ${url}`);
  }
  usedPaths.set(name, url);
  return name;
}

/** 资源下载默认并发数：够快又不至于一次性对 CDN 开满连接 */
export const RESOURCE_DOWNLOAD_CONCURRENCY = 5;

/**
 * 有界并发 map：最多 limit 个任务同时在执行，结果按下标回填（保序）。
 * 资源下载等网络 IO 密集型批量操作用它，避免逐个 await 串行拖慢，
 * 也避免无上限 Promise.all 一次性开几百个连接。
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const runWorker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export interface DownloadResult {
  url: string;
  localPath: string;
  success: boolean;
  /** true 表示本轮新建；false 表示已有同内容文件被复用。 */
  created?: boolean;
  error?: string;
}

// 语雀的图片/附件只会落在这些域名上。原实现对 body_html 里抽出的任意 URL 都附带用户认证头去下载：
// 文档正文里写一个 <img src="https://attacker/"> 就能拿到用户 token（同时也构成 SSRF）。
const TRUSTED_RESOURCE_HOSTS = (process.env.YUQUE_TRUSTED_RESOURCE_HOSTS || "yuque.com,nlark.com,yuque.net")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

/** 只允许 https/http + 白名单域名；IP 字面量、localhost、内网主机名一律拒绝 */
export function isTrustedResourceUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(":") || host === "localhost" || host.endsWith(".localhost")) return false;
  return TRUSTED_RESOURCE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export const RESOURCE_MAX_BYTES = 50 * 1024 * 1024;

function bodyToNodeStream(body: NonNullable<Response["body"]>): Readable {
  return Readable.fromWeb(body as NodeReadableStream);
}

function createLimitedHasher() {
  const hash = createHash("sha256");
  let size = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > RESOURCE_MAX_BYTES) {
        callback(new Error(`资源超过 ${RESOURCE_MAX_BYTES} 字节上限`));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  return { limiter, digest: () => hash.digest("hex") };
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export async function downloadFile(
  url: string,
  destPath: string,
  _token?: string,
): Promise<DownloadResult> {
  // 下载资源不携带任何凭据（语雀 CDN 的图片本来就是签名 URL，不需要 token）
  if (!isTrustedResourceUrl(url)) {
    return { url, localPath: destPath, success: false, error: "非语雀资源域名，已跳过下载（不发送任何凭据）" };
  }
  try {
    const res = await fetchWithRetry(url, {
      headers: {
        "User-Agent": "yuque-ai-mcp/2.1.0",
      },
      redirect: "manual",
    }, `Download: ${url}`);

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      return { url, localPath: destPath, success: false, error: `拒绝资源重定向 [${res.status}]` };
    }
    if (!res.ok) {
      await res.body?.cancel();
      return { url, localPath: destPath, success: false, error: `HTTP ${res.status}` };
    }
    const declaredSize = Number(res.headers.get("content-length") || 0);
    if (declaredSize > RESOURCE_MAX_BYTES) {
      await res.body?.cancel();
      return { url, localPath: destPath, success: false, error: `资源超过 ${RESOURCE_MAX_BYTES} 字节上限` };
    }
    if (!res.body) return { url, localPath: destPath, success: false, error: "资源响应无正文" };

    let handle;
    try {
      handle = await open(destPath, "wx");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      // 不替换已有文件：只流式计算新内容摘要，与既有文件比对。
      const { limiter, digest } = createLimitedHasher();
      await pipeline(bodyToNodeStream(res.body), limiter, new Writable({
        write(_chunk, _encoding, callback) { callback(); },
      }));
      const existingDigest = await hashFile(destPath);
      if (existingDigest !== digest()) {
        return { url, localPath: destPath, success: false, error: `资源已存在且内容不同，拒绝覆盖: ${destPath}` };
      }
      return { url, localPath: destPath, success: true, created: false };
    }

    let completed = false;
    try {
      const { limiter } = createLimitedHasher();
      await pipeline(bodyToNodeStream(res.body), limiter, handle.createWriteStream({ autoClose: false }));
      completed = true;
      return { url, localPath: destPath, success: true, created: true };
    } finally {
      await handle.close();
      // 仅清理由本次 wx 独占创建且未写完的文件，绝不删除既有文件。
      if (!completed) await unlink(destPath).catch(() => undefined);
    }
  } catch (err) {
    return {
      url,
      localPath: destPath,
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
