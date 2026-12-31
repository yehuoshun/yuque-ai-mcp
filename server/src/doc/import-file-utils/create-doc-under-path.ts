/**
 * doc/import-file-utils/create-doc-under-path — 目录下建文档（import-url / copy-doc / import-file 共用）
 */

import { apiPost, isErrorResult } from "../../common/api-client.js";
import { ensureDirectoryPath, appendDocToToc } from "../../common/toc-ops.js";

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
