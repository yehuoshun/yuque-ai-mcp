/**
 * common/toc-ops/resolve — TOC 目标解析
 */

import { getTocCached } from "../toc-cache.js";
import { findTitleNode } from "./ensure.js";

/**
 * 解析 target：支持 target_uuid 或 target_title（+ 可选 parent_uuid）。
 * 修复：支持指定 parent_uuid 查找嵌套同名 TITLE。
 */
export async function resolveTarget(
  bookId: string,
  op: { target_uuid?: string; target_title?: string; target_parent_uuid?: string },
): Promise<string | undefined> {
  if (op.target_uuid) return op.target_uuid;
  if (op.target_title) {
    const nodes = await getTocCached(bookId);
    const node = findTitleNode(nodes, op.target_title, op.target_parent_uuid);
    if (!node) {
      const hint = op.target_parent_uuid
        ? `找不到 TITLE: ${op.target_title} (parent_uuid: ${op.target_parent_uuid})`
        : `找不到 TITLE: ${op.target_title}`;
      throw new Error(hint);
    }
    return node.uuid as string;
  }
  return undefined;
}
