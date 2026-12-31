/**
 * common/toc-ops/verify — TOC 写操作回读校验
 *
 * 语雀的 TOC 写接口存在「HTTP 200 但没生效」的假成功与最终一致延迟，
 * 所有移动/挂载类操作都必须回读校验后才能对调用方报成功。
 * 详见 references/api/toc_api.md「高频连续创建 → TOC 写路径静默积压」节。
 */

import { getTocCached, invalidateTocCache } from "../toc-cache.js";

/**
 * 回读 TOC，确认 docIds 全部挂在 targetUuid 之下（targetUuid 为 null 表示根目录）。
 */
export async function verifyDocPlacement(
  bookId: string,
  targetUuid: string | null,
  docIds: number[],
): Promise<{ ok: boolean; missing: number[]; unavailable?: boolean }> {
  // 上游目录写接口是最终一致的：刚 PUT 完立刻回读经常还是旧结构，
  // 实测（2026-11-21 临时知识库）成功移动会被判成「未生效」。故轮询 3 次再下结论。
  let missing = docIds;
  let unavailable = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
    invalidateTocCache(bookId);
    let nodes: Array<Record<string, unknown>> = [];
    try {
      nodes = await getTocCached(bookId);
    } catch {
      missing = docIds;
      unavailable = true;
      continue;
    }
    missing = docIds.filter((docId) => {
      const node = nodes.find((n) => n.doc_id === docId);
      if (!node) return true;
      return String(node.parent_uuid ?? "") !== (targetUuid ?? "");
    });
    if (missing.length === 0) return { ok: true, missing: [] };
  }
  return { ok: false, missing, unavailable };
}

/**
 * 回读 TOC，确认 nodeUuid 挂在 targetUuid 之下（moveNode 用：手上只有 node_uuid）。
 * 与 verifyDocPlacement 同一套轮询策略；返回 state 以便区分「没落位」和「读不到」。
 */
export async function verifyNodePlacement(
  bookId: string,
  targetUuid: string | null,
  nodeUuid: string,
): Promise<{ ok: boolean; state: "ok" | "not_applied" | "unavailable"; observedParent: string | null }> {
  let last: { ok: boolean; state: "ok" | "not_applied" | "unavailable"; observedParent: string | null } = {
    ok: false, state: "not_applied", observedParent: null,
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
    invalidateTocCache(bookId);
    let nodes: Array<Record<string, unknown>> = [];
    try {
      nodes = await getTocCached(bookId);
    } catch {
      last = { ok: false, state: "unavailable", observedParent: null };
      continue;
    }
    const node = nodes.find((n) => n.uuid === nodeUuid);
    if (!node) { last = { ok: false, state: "not_applied", observedParent: null }; continue; }
    const parent = String(node.parent_uuid ?? "");
    if (parent === (targetUuid ?? "")) return { ok: true, state: "ok", observedParent: parent || null };
    last = { ok: false, state: "not_applied", observedParent: parent || null };
  }
  return last;
}
