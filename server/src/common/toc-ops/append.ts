/**
 * common/toc-ops/append — 文档追加到 TOC
 */

import { apiPut, isErrorResult } from "../api-client.js";
import { invalidateTocCache } from "../toc-cache.js";

/**
 * 将文档追加到 TOC 指定节点下。
 * 供 create_doc / copy_doc / import_url / import_file 共用。
 */
export async function appendDocToToc(
  bookId: string,
  docId: number,
  parentUuid?: string,
): Promise<{ ok: boolean; warning?: string }> {
  try {
    const payload: Record<string, unknown> = {
      action: "appendNode",
      action_mode: "child",
      type: "DOC",
      doc_ids: [docId],
    };
    if (parentUuid) payload.target_uuid = parentUuid;
    const res = await apiPut(`/repos/${bookId}/toc`, payload, "Append doc to TOC");
    if (isErrorResult(res)) {
      return { ok: false, warning: "文档创建成功，但追加到目录失败。请手动在语雀网页端调整目录。" };
    }
    invalidateTocCache(bookId);
    return { ok: true };
  } catch {
    return { ok: false, warning: "文档创建成功，但追加到目录时网络异常，请手动在语雀网页端调整目录。" };
  }
}
