/**
 * repo/export-toc — TOC 树构建与目录映射
 */

import { join } from "node:path";
import { sanitizeFilename } from "../common/export-common.js";

interface TocNode {
  uuid: string;
  title: string;
  parent_uuid: string;
  child_uuid: string;
  doc_id?: number;
  type: string;
  url: string;
}

/**
 * 根据 TOC 树构建 doc_id → 相对目录路径 的映射
 */
export function buildTocDocDirMap(nodes: TocNode[]): Map<number, string> {
  const map = new Map<number, string>();

  if (!nodes || nodes.length === 0) return map;

  const nodeByUuid = new Map<string, TocNode>();
  for (const n of nodes) {
    nodeByUuid.set(n.uuid, n);
  }

  const pathCache = new Map<string, string>();
  const MAX_DEPTH = 50; // 防御：循环引用或异常深层目录

  function getPath(uuid: string): string {
    const cached = pathCache.get(uuid);
    if (cached !== undefined) return cached;
    const node = nodeByUuid.get(uuid);
    if (!node) return "";
    let depth = 0;
    let current = uuid;
    const parts: string[] = [];
    while (current) {
      if (depth++ > MAX_DEPTH) break;
      const n = nodeByUuid.get(current);
      if (!n) break;
      const c = pathCache.get(current);
      if (c !== undefined) { parts.unshift(c); break; }
      parts.unshift(sanitizeFilename(n.title));
      current = n.parent_uuid;
    }
    const result = parts.length > 0 ? join(...parts) : "";
    pathCache.set(uuid, result);
    return result;
  }

  for (const n of nodes) {
    if (n.type === "DOC" && n.doc_id !== null && n.doc_id !== undefined) {
      const dirPath = n.parent_uuid ? getPath(n.parent_uuid) : "";
      map.set(n.doc_id, dirPath);
    }
  }

  return map;
}