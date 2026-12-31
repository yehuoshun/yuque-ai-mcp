/**
 * doc/import-file-utils/local-refs — 从 Markdown 中提取本地引用
 */

import { extname, resolve, sep } from "node:path";
import type { AssetRef } from "./types.js";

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
