/**
 * common/export-common — 导出工具公共函数
 *
 * 被 export-repo.ts（批量导出）和 export-doc.ts（单篇导出）共享。
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, realpath, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { unescapeHtml } from "./text-utils.js";
import { fetchWithRetry } from "./api-client.js";

// ─── 导出目录围栏 ───────────────────────────────────────

/**
 * 解析并校验导出目录：必须落在 YUQUE_EXPORT_ROOT（默认进程 cwd）之内。
 * 三个导出工具（export_repo / export_doc / export_resources）共用，
 * 避免「只给 export_repo 加了围栏、另外两个仍可写任意绝对路径」的绕过面。
 */
function isPathInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function resolveExportDir(rawOutputDir: string): { dir: string; error?: string } {
  const root = resolve(process.env.YUQUE_EXPORT_ROOT || process.cwd());
  // 根目录本身是文件系统根时，围栏等于失效（任何绝对路径都在它之下），直接拒绝
  if (root === resolve(root, sep)) {
    return { dir: root, error: "YUQUE_EXPORT_ROOT 不能是文件系统根目录，请指定一个具体的导出根（如 D:/yuque-export 或 /data/yuque）" };
  }
  const dir = resolve(root, rawOutputDir);
  if (!isPathInside(root, dir)) {
    return { dir, error: `output_dir 必须位于 ${root} 之内（可设置 YUQUE_EXPORT_ROOT 放宽）: ${dir}` };
  }
  return { dir };
}

/**
 * mkdir 之后再次校验真实路径，阻止导出根内的 symlink / junction 把写入引向根外。
 * 返回 outputDir 的真实路径；同时逐级检查到根目录之间的现存父目录。
 */
export async function ensureSafeExportDir(outputDir: string): Promise<string> {
  const rootGuard = resolveExportDir(".");
  if (rootGuard.error) throw new Error(rootGuard.error);
  const [realRoot, realOutput] = await Promise.all([realpath(rootGuard.dir), realpath(outputDir)]);
  if (!isPathInside(realRoot, realOutput)) {
    throw new Error(`导出目录的真实路径越过 YUQUE_EXPORT_ROOT: ${realOutput}`);
  }
  let parent = dirname(realOutput);
  while (parent !== realRoot && isPathInside(realRoot, parent)) {
    const checkedParent = await realpath(parent);
    if (!isPathInside(realRoot, checkedParent)) {
      throw new Error(`导出父目录的真实路径越过 YUQUE_EXPORT_ROOT: ${checkedParent}`);
    }
    parent = dirname(checkedParent);
  }
  return realOutput;
}

/** 普通文档独占创建：既有用户文件（包括符号链接）一律不覆盖。 */
export async function writeNewTextFile(filePath: string, content: string): Promise<void> {
  try {
    await writeFile(filePath, content, { encoding: "utf-8", flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`文件已存在，拒绝覆盖: ${filePath}`);
    }
    throw err;
  }
}

// ─── 资源提取 ─────────────────────────────────────────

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

// ─── 图片下载 ─────────────────────────────────────────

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

// ─── Markdown 生成 ────────────────────────────────────

export function formatFrontMatter(doc: {
  title: string;
  slug: string;
  created_at: string;
  updated_at: string;
  word_count: number;
  description?: string;
}): string {
  return [
    "---",
    `title: "${doc.title.replace(/"/g, '\\"')}"`,
    `slug: ${doc.slug}`,
    `created: ${doc.created_at}`,
    `updated: ${doc.updated_at}`,
    `word_count: ${doc.word_count}`,
    ...(doc.description ? [`description: "${doc.description.replace(/"/g, '\\"')}"`] : []),
    "---",
    "",
  ].join("\n");
}

// ─── 辅助函数 ─────────────────────────────────────────

/** 安全文件名：去除非法字符、按 UTF-8 字节截断、去掉结尾点与空格
 *  Linux（ext4/xfs、Docker overlayfs）单个文件名上限是 255 字节，不是 255 个字符：
 *  200 个汉字 = 600 字节，按字符截断在 Linux 上会 ENAMETOOLONG 导致整篇导出失败。
 *  这里按 180 字节截断给 ".md" 和去重后缀留余量，并且不切断代理对/多字节序列。 */
export function sanitizeFilename(name: string): string {
  let out = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim();
  // Windows 不允许结尾的点与空格（Linux 允许），交叉导出时统一去掉
  out = out.replace(/[. ]+$/, "");
  const encoder = new TextEncoder();
  if (encoder.encode(out).length > 180) {
    let bytes = 0;
    let cut = "";
    for (const ch of out) {
      const n = encoder.encode(ch).length;
      if (bytes + n > 180) break;
      bytes += n;
      cut += ch;
    }
    out = cut;
  }
  return out || "untitled";
}

/** 把相对路径包成 Markdown 链接目标。文件名里的空格、圆括号会让裸 `](path)` 被渲染器
 *  提前截断（如 `日记(恢复).md`），CommonMark 的尖括号目标 `<...>` 允许这些字符原样出现；
 *  普通路径保持裸写，输出不产生无谓噪音。 */
export function mdLinkTarget(path: string): string {
  return /[\s()]/.test(path) ? `<${path}>` : path;
}

/** Markdown 链接文本转义：`[` `]` 防嵌套链接、`|` 防表格断列、`\` 防转义符注入 */
export function mdLinkText(text: string): string {
  return text.replace(/([\\[\]|])/g, "\\$1");
}

/** 简单 HTML → Markdown 转换 */
export function htmlToMarkdown(html: string): string {
  let md = html;

  md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, (_, c) => `\n# ${stripHtml(c)}\n`);
  md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, (_, c) => `\n## ${stripHtml(c)}\n`);
  md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, (_, c) => `\n### ${stripHtml(c)}\n`);
  md = md.replace(/<h4[^>]*>(.*?)<\/h4>/gi, (_, c) => `\n#### ${stripHtml(c)}\n`);
  md = md.replace(/<h5[^>]*>(.*?)<\/h5>/gi, (_, c) => `\n##### ${stripHtml(c)}\n`);
  md = md.replace(/<h6[^>]*>(.*?)<\/h6>/gi, (_, c) => `\n###### ${stripHtml(c)}\n`);

  md = md.replace(/<(strong|b)[^>]*>(.*?)<\/(strong|b)>/gi, "**$2**");
  md = md.replace(/<(em|i)[^>]*>(.*?)<\/(em|i)>/gi, "*$2*");

  md = md.replace(/<a[^>]+href="([^"]*)"[^>]*>(.*?)<\/a>/gi, "[$2]($1)");
  md = md.replace(/<img[^>]+src="([^"]*)"[^>]*\/?>/gi, "![]($1)");

  md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, (_, c) => `\n${stripHtml(c)}\n`);
  md = md.replace(/<br\s*\/?>/gi, "\n");
  md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, (_, c) => `- ${stripHtml(c)}`);

  md = md.replace(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gi, (_, c) => `\n\`\`\`\n${unescapeHtml(c)}\n\`\`\`\n`);
  md = md.replace(/<code[^>]*>(.*?)<\/code>/gi, "`$1`");

  md = md.replace(/<(del|s|strike)[^>]*>(.*?)<\/(del|s|strike)>/gi, "~~$2~~");
  md = md.replace(/<hr\s*\/?>/gi, "\n---\n");

  md = md.replace(/<[^>]+>/g, "");
  md = unescapeHtml(md);
  md = md.replace(/\n{3,}/g, "\n\n");

  return md.trim();
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

export { unescapeHtml } from "./text-utils.js";
