/**
 * web-doc/common — 共享常量与校验逻辑
 *
 * 消除 web-doc/ 下多个文件中重复的 REFERER 常量和 TOC 回读校验函数。
 */

import { isErrorResult } from "../common/api-client.js";
import { webRequest } from "../common/web-request.js";

/** 通用 web-doc 请求 referer */
export const WEB_DOC_REFERER = "https://www.yuque.com/";

/**
 * 回读目标库 TOC，确认单个节点真的落到目标目录下。
 * PUT /api/catalog_nodes/move 会「假成功」（HTTP 200 但节点没动），必须回读校验。
 */
export async function verifyNodeUnderTarget(
  bookId: string | number,
  nodeUuid: string,
  targetUuid: string | null,
): Promise<{ ok: boolean; found: boolean; observedParent: string | null; error?: string }> {
  let last: { ok: boolean; found: boolean; observedParent: string | null; error?: string } = {
    ok: false, found: false, observedParent: null,
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
    const url = `https://www.yuque.com/api/catalog_nodes?book_id=${encodeURIComponent(bookId)}`;
    const result = await webRequest(url, { referer: WEB_DOC_REFERER });
    if (isErrorResult(result)) {
      last = { ok: false, found: false, observedParent: null, error: "回读目标库 TOC 失败" };
      continue;
    }
    const nodes = ((result as { data?: Array<Record<string, unknown>> }).data) ?? [];
    const node = nodes.find((n) => n.uuid === nodeUuid);
    if (!node) { last = { ok: false, found: false, observedParent: null }; continue; }
    const parent = String(node.parent_uuid ?? "");
    if (parent === (targetUuid ?? "")) return { ok: true, found: true, observedParent: parent || null };
    last = { ok: false, found: true, observedParent: parent || null };
  }
  return last;
}

/**
 * 回读目标库 TOC，确认这批节点真的落到 targetUuid 之下。
 * PUT /api/catalog_nodes/batch 只要 HTTP 200 就返回，实际可能一个都没动。
 */
export async function verifyNodesUnderTarget(
  bookId: string | number,
  nodeUuids: string[],
  targetUuid: string,
): Promise<{ moved: string[]; notMoved: string[]; error?: string }> {
  let last: { moved: string[]; notMoved: string[]; error?: string } = { moved: [], notMoved: nodeUuids };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
    const url = `https://www.yuque.com/api/catalog_nodes?book_id=${encodeURIComponent(bookId)}`;
    const result = await webRequest(url, { referer: WEB_DOC_REFERER });
    if (isErrorResult(result)) {
      last = { moved: [], notMoved: nodeUuids, error: "回读目标库 TOC 失败" };
      continue;
    }
    const nodes = ((result as { data?: Array<Record<string, unknown>> }).data) ?? [];
    const moved: string[] = [];
    const notMoved: string[] = [];
    for (const uuid of nodeUuids) {
      const node = nodes.find((n) => n.uuid === uuid);
      if (node && String(node.parent_uuid ?? "") === targetUuid) moved.push(uuid);
      else notMoved.push(uuid);
    }
    last = { moved, notMoved };
    if (notMoved.length === 0) return last;
  }
  return last;
}