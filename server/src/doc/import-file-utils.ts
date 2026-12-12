/**
 * doc/import-file-utils — 文件导入工具函数
 *
 * 从 import-file.ts 拆分出来的通用工具函数：
 * - uploadImage / uploadAttachment：上传文件到语雀 CDN
 * - isEmbeddable / parseAttachmentContent：附件内容解析（docx/xlsx/pptx/pdf）
 * - extractLocalRefs：从 Markdown 中提取本地引用
 * - processAssets：按模式处理引用（direct/upload_assets/embed_assets）
 */

import { readFileSync, existsSync } from "node:fs";
import { join, dirname, extname, basename, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { apiPost, apiGet, isErrorResult, fetchWithRetry, USER_AGENT } from "../common/api-client.js";
import { ensureDirectoryPath, appendDocToToc } from "../common/toc-ops.js";

// ─── 类型 ──────────────────────────────────────────────

export type ImportMode = "direct" | "upload_assets" | "embed_assets";

export interface AssetRef {
  originalPath: string;
  absolutePath: string;
  type: "image" | "attachment";
  ext: string;
  cdnUrl?: string;
  embedDocId?: number;
  embedDocSlug?: string;
  error?: string;
}

// ─── 文件上传（图片/附件共用一条 CDN 通道） ──────────────

/**
 * 上传文件到语雀 CDN。
 * 图片与附件的请求只差 `type` 参数和重试标签，逻辑完全一致，集中在这里避免两处各改一半。
 */
async function uploadToCdn(
  filePath: string,
  cookie: string,
  ctoken: string,
  userId: string,
  type: "image" | "attachment",
  label: string,
): Promise<{ ok: boolean; url: string; error?: string }> {
  try {
    const buffer = readFileSync(filePath);
    const fileName = basename(filePath);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(buffer)]), fileName);

    const url = `https://www.yuque.com/api/upload/attach?attachable_type=User&attachable_id=${userId}&type=${type}&ctoken=${ctoken}`;

    const res = await fetchWithRetry(url, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "x-csrf-token": ctoken,
        Referer: "https://www.yuque.com/",
        Origin: "https://www.yuque.com",
        "User-Agent": USER_AGENT,
      },
      body: form,
    }, `${label}: ${fileName}`);

    if (!res.ok) {
      const text = await res.text();
      return { ok: false, url: "", error: `HTTP ${res.status}: ${text.slice(0, 100)}` };
    }

    const data = await res.json() as { data?: { filekey?: string }; filekey?: string };
    const filekey = data?.data?.filekey || data?.filekey || "";
    const cdnUrl = filekey ? `https://cdn.nlark.com/${filekey}` : "";

    return { ok: !!cdnUrl, url: cdnUrl, error: cdnUrl ? undefined : "No filekey in response" };
  } catch (err) {
    return {
      ok: false,
      url: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 取当前登录用户 id，作为上传接口的 attachable_id。
 * 以前失败时被静默置空继续上传：URL 里出现 `attachable_id=`，排查时看不出
 * 真正的根因（是 /user 没取到，还是上传接口本身报错），所以这里把失败原样返回。
 */
async function fetchUserIdForUpload(): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  try {
    const userData = await apiGet("/user", undefined, "Get user for upload");
    if (isErrorResult(userData)) {
      const detail = JSON.stringify(userData.content?.[0]?.text ?? userData).slice(0, 200);
      return { ok: false, error: `获取用户信息失败（上传需要 user_id）: ${detail}` };
    }
    const id = (userData as { data?: { id?: unknown } }).data?.id;
    if (id === undefined || id === null || id === "") {
      // 以前 String(undefined) 会得到字符串 "undefined"，被当成合法 id 拼进 URL
      return { ok: false, error: "获取用户信息失败（上传需要 user_id）: 响应里没有 data.id" };
    }
    return { ok: true, userId: String(id) };
  } catch (err) {
    return { ok: false, error: `获取用户信息失败（上传需要 user_id）: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** 上传图片（type=image） */
export function uploadImage(
  filePath: string,
  cookie: string,
  ctoken: string,
  userId: string,
): Promise<{ ok: boolean; url: string; error?: string }> {
  return uploadToCdn(filePath, cookie, ctoken, userId, "image", "Upload image");
}

/** 上传附件（type=attachment） */
export function uploadAttachmentFile(
  filePath: string,
  cookie: string,
  ctoken: string,
  userId: string,
): Promise<{ ok: boolean; url: string; error?: string }> {
  return uploadToCdn(filePath, cookie, ctoken, userId, "attachment", "Upload attachment");
}

// ─── 附件内容解析 ──────────────────────────────────────

/** Windows 下只有 python（没有 python3 命令）；探测一次并缓存，两者都找不到时返回 python3 让上层 catch 记录真实错误。 */
let _pythonBin: string | null = null;
function pythonBin(): string {
  if (_pythonBin !== null) return _pythonBin;
  for (const cand of ["python3", "python"]) {
    try {
      execFileSync(cand, ["--version"], { stdio: "ignore", timeout: 5000 });
      _pythonBin = cand;
      return cand;
    } catch { /* 试下一个 */ }
  }
  _pythonBin = "python3"; // 保持旧行为：让 execFileSync 抛真实错误
  return _pythonBin;
}

const EMBEDDABLE_EXTS = new Set([".docx", ".xlsx", ".pptx", ".pdf"]);

export function isEmbeddable(ext: string): boolean {
  return EMBEDDABLE_EXTS.has(ext.toLowerCase());
}

/**
 * 解析附件内容为 Markdown
 * 当前简化实现：提取文本内容。后续可集成专门的解析库。
 */
export function parseAttachmentContent(filePath: string, ext: string): string {
  const fileName = basename(filePath);

  // PDF: 尝试用 pdftotext
  if (ext === ".pdf") {
    try {
      // execFileSync + 参数数组：不经 shell，filePath 里的引号、分号、$( ) 都不会变成命令
      const text = execFileSync("pdftotext", ["-layout", filePath, "-"], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
      });
      if (text.trim()) return text.trim();
    } catch {
      // pdftotext 不可用，降级
    }
  }

  // docx: 尝试用 pandoc
  if (ext === ".docx") {
    try {
      const text = execFileSync("pandoc", [filePath, "-t", "markdown", "--wrap=none"], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (text.trim()) return text.trim();
    } catch {
      // pandoc 不可用，降级
    }
  }

  // xlsx: 尝试用 python 解析
  if (ext === ".xlsx") {
    try {
      const script = `
import openpyxl, sys
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
for name in wb.sheetnames:
    ws = wb[name]
    print(f"## {name}")
    for row in ws.iter_rows(values_only=True):
        print(" | ".join(str(c) if c is not None else "" for c in row))
`;
      // 路径通过 argv 传入（sys.argv[1]），脚本内不再有任何字符串插值
      // PYTHONIOENCODING：Windows 下 Python 管道 stdout 默认跟随系统编码（GBK），中文输出会被按 UTF-8 解成乱码
      const text = execFileSync(pythonBin(), ["-c", script, filePath], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      });
      if (text.trim()) return text.trim();
    } catch {
      // 解析失败，降级
    }
  }

  // pptx: 尝试用 python-pptx
  if (ext === ".pptx") {
    try {
      const script = `
import sys
from pptx import Presentation
prs = Presentation(sys.argv[1])
for i, slide in enumerate(prs.slides, 1):
    print(f"## 幻灯片 {i}")
    for shape in slide.shapes:
        if shape.has_text_frame:
            for para in shape.text_frame.paragraphs:
                text = para.text.strip()
                if text:
                    print(text)
        if shape.has_table:
            table = shape.table
            for row in table.rows:
                print(" | ".join(cell.text for cell in row.cells))
`;
      // 路径通过 argv 传入（sys.argv[1]），脚本内不再有任何字符串插值
      const text = execFileSync(pythonBin(), ["-c", script, filePath], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      });
      if (text.trim()) return text.trim();
    } catch {
      // 解析失败，降级
    }
  }

  // 通用降级：pandoc
  try {
    const text = execFileSync("pandoc", [filePath, "-t", "markdown", "--wrap=none"], {
      encoding: "utf-8",
      timeout: 30_000,
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (text.trim()) return text.trim();
  } catch {
    // 所有解析器都不可用
  }

  return `*（无法解析 ${fileName} 的内容，请手动查看附件）*`;
}

// ─── 引用提取 ──────────────────────────────────────────

/** 图片扩展名集合（模块级，避免每次循环重建） */
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp", ".ico"]);

/**
 * 把 Markdown 里的本地引用解析成绝对路径，并强制限制在 baseDir 内。
 * 逃出基准目录（../、外部绝对路径、Windows 盘符路径）一律返回空串，由调用方标记失败。
 */
function resolveLocalRef(baseDir: string, rawPath: string): string {
  const base = resolve(baseDir);
  const target = resolve(base, rawPath);
  if (target !== base && !target.startsWith(base + sep)) return "";
  return target;
}

/** 从 Markdown 内容中提取本地引用（图片 + 附件） */
export function extractLocalRefs(md: string, baseDir: string): AssetRef[] {
  const refs: AssetRef[] = [];
  const seen = new Set<string>();

  // ![](path) 和 ![alt](path)
  const imgRegex = /!\[.*?\]\(([^)]+)\)/g;
  let match;
  while ((match = imgRegex.exec(md)) !== null) {
    const rawPath = match[1];
    if (rawPath.startsWith("http://") || rawPath.startsWith("https://")) continue;
    if (seen.has(rawPath)) continue;
    seen.add(rawPath);

    const absolutePath = resolveLocalRef(baseDir, rawPath);
    const ext = extname(rawPath).toLowerCase();

    refs.push({
      originalPath: rawPath,
      absolutePath,
      type: "image",
      ext,
      ...(absolutePath ? {} : { error: `引用路径超出导入目录，已跳过: ${rawPath}` }),
    });
  }

  // [text](path) — 非图片链接，可能是附件
  const linkRegex = /\[([^\]]*)\]\(([^)]+)\)/g;
  while ((match = linkRegex.exec(md)) !== null) {
    const rawPath = match[2];
    if (rawPath.startsWith("http://") || rawPath.startsWith("https://")) continue;
    if (rawPath.startsWith("#")) continue; // 锚点
    if (seen.has(rawPath)) continue;
    seen.add(rawPath);

    const absolutePath = resolveLocalRef(baseDir, rawPath);
    const ext = extname(rawPath).toLowerCase();

    // 判断是图片还是附件
    const type = IMAGE_EXTS.has(ext) ? "image" : "attachment";

    refs.push({
      originalPath: rawPath,
      absolutePath,
      type,
      ext,
      ...(absolutePath ? {} : { error: `引用路径超出导入目录，已跳过: ${rawPath}` }),
    });
  }

  return refs;
}

// ─── 目录下建文档（import-url / copy-doc / import-file 共用） ──

/**
 * 在指定目录下创建一份文档并挂到 TOC。
 * import-url / copy-doc / import-file 三个工具的「逐路径建文档」循环体完全同款，
 * 集中在此避免三处各改一半。返回结构（path/doc_id/slug/error/warning）与原先逐字一致。
 */
export async function createDocUnderPath(
  bookId: string,
  path: string,
  payload: { title: string; body: string; format: string; slug?: string },
  logLabel: string,
): Promise<{ path: string; doc_id?: number; slug?: string; error?: string; warning?: string }> {
  try {
    const dirResult = await ensureDirectoryPath(bookId, path);
    if (!dirResult.uuid) return { path, error: dirResult.error || "目录创建失败" };
    const data = await apiPost(`/repos/${bookId}/docs`, payload, logLabel);
    if (isErrorResult(data)) {
      const errMsg = (data as { content?: Array<{ text: string }> }).content?.[0]?.text || "Unknown error";
      return { path, error: errMsg };
    }
    const newDoc = (data as { data?: { id: number; slug: string } }).data;
    if (!newDoc?.id) return { path, error: "文档创建返回无 ID" };
    const { warning } = await appendDocToToc(bookId, newDoc.id, dirResult.uuid);
    return { path, doc_id: newDoc.id, slug: newDoc.slug, ...(warning ? { warning } : {}) };
  } catch (err) {
    return { path, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── 按模式处理引用 ──────────────────────────────────

export interface AssetResult {
  original: string;
  type: string;
  cdnUrl?: string;
  embedDocId?: number;
  embedDocSlug?: string;
  error?: string;
}

/**
 * 按模式处理所有本地引用，返回处理结果列表。
 * 从 import-file.ts handler 中抽离，保持 handler 简洁。
 */
export async function processAssets(
  mode: ImportMode,
  refs: AssetRef[],
  bookId: string,
  cfg: { cookie?: string; ctoken?: string; token: string; api_base: string },
): Promise<AssetResult[]> {
  const results: AssetResult[] = [];

  if (mode === "direct") {
    for (const ref of refs) {
      results.push({ original: ref.originalPath, type: ref.type });
    }
    return results;
  }

  if (mode === "upload_assets") {
    const cookie = cfg.cookie || "";
    const ctoken = cfg.ctoken || "";
    const hasCookie = !!cookie && !!ctoken;

    if (!hasCookie) {
      return [{ original: "", type: "error", error: "upload_assets 模式需要配置 Cookie 和 ctoken" }];
    }

    // 获取 user_id（失败就不再继续上传：以前静默置空后 attachable_id 空值混进上传 URL，根因被吞）
    const userIdResult = await fetchUserIdForUpload();
    if (!userIdResult.ok) {
      return [{ original: "", type: "error", error: userIdResult.error }];
    }
    const userId = userIdResult.userId;

    for (const ref of refs) {
      if (ref.error) {
        results.push({ original: ref.originalPath, type: ref.type, error: ref.error });
        continue;
      }
      if (!existsSync(ref.absolutePath)) {
        results.push({ original: ref.originalPath, type: ref.type, error: "文件不存在" });
        continue;
      }

      if (ref.type === "image") {
        const result = await uploadImage(ref.absolutePath, cookie, ctoken, userId);
        if (result.ok) {
          results.push({ original: ref.originalPath, type: "image", cdnUrl: result.url });
        } else {
          results.push({ original: ref.originalPath, type: "image", error: result.error });
        }
      } else {
        const result = await uploadAttachmentFile(ref.absolutePath, cookie, ctoken, userId);
        if (result.ok) {
          results.push({ original: ref.originalPath, type: "attachment", cdnUrl: result.url });
        } else {
          results.push({ original: ref.originalPath, type: "attachment", error: result.error });
        }
      }
    }
    return results;
  }

  if (mode === "embed_assets") {
    const cookie = cfg.cookie || "";
    const ctoken = cfg.ctoken || "";
    /** 懒取 user_id：只有真的遇到图片才多打一次 /user */
    let embedUserId: string | null = null;

    for (const ref of refs) {
      try {
        if (ref.error) {
          results.push({ original: ref.originalPath, type: ref.type, error: ref.error });
          continue;
        }
        if (!existsSync(ref.absolutePath)) {
          results.push({ original: ref.originalPath, type: ref.type, error: "文件不存在" });
          continue;
        }

        if (ref.type === "image") {
          // 图片在 embed_assets 下同样必须换成 CDN 地址：以前这里只 push 一个空结果，
          // 正文里的 ![](./x.png) 原样留在语雀文档里（必然裂图），而 assets 统计显示 failed=0。
          if (!cookie || !ctoken) {
            results.push({
              original: ref.originalPath,
              type: "image",
              error: "图片需上传到语雀 CDN，但未配置 Cookie/ctoken",
            });
            continue;
          }
          if (embedUserId === null) {
            const fetched = await fetchUserIdForUpload();
            if (!fetched.ok) {
              // 以前这里吞错后用空 user_id 继续，上传 URL 的 attachable_id 为空，难以定位根因
              results.push({ original: ref.originalPath, type: "image", error: fetched.error });
              continue;
            }
            embedUserId = fetched.userId;
          }
          const uploaded = await uploadImage(ref.absolutePath, cookie, ctoken, embedUserId);
          results.push(uploaded.ok
            ? { original: ref.originalPath, type: "image", cdnUrl: uploaded.url }
            : { original: ref.originalPath, type: "image", error: uploaded.error });
          continue;
        }

        if (!isEmbeddable(ref.ext)) {
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: `不支持转义的格式: ${ref.ext}`,
          });
          continue;
        }

        let content: string;
        try {
          content = parseAttachmentContent(ref.absolutePath, ref.ext);
        } catch (parseErr) {
          const errMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
          content = `*（${basename(ref.absolutePath)} 解析异常: ${errMsg}，请手动查看附件）*`;
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: `解析异常: ${errMsg}`,
          });
          continue;
        }

        const assetTitle = basename(ref.absolutePath).replace(/\.[^.]+$/, "");

        const payload: Record<string, unknown> = {
          title: assetTitle,
          body: content,
          format: "markdown",
        };
        const data = await apiPost(`/repos/${bookId}/docs`, payload, `Create embed doc: ${assetTitle}`);
        if (isErrorResult(data)) {
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: "创建子文档失败",
          });
          continue;
        }

        const newDoc = (data as { data?: { id: number; slug: string } }).data;
        if (!newDoc?.id) {
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: "子文档创建返回无 ID",
          });
          continue;
        }

        results.push({
          original: ref.originalPath,
          type: "attachment",
          embedDocId: newDoc.id,
          embedDocSlug: newDoc.slug,
        });
      } catch (err) {
        results.push({
          original: ref.originalPath,
          type: ref.type,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  }

  return results;
}
