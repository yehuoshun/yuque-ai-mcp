/** board 工具共用参数解析 */

import { check, fail, optId, optionalString, toIdNum } from "../common/validate.js";

export interface BoardDocumentTarget {
  docId?: number;
  url?: string;
}

/** doc_id / url 必须且只能提供一个，并统一归一化 doc_id。 */
export function resolveBoardDocument(
  args?: Record<string, unknown>,
): BoardDocumentTarget | ReturnType<typeof fail> {
  const invalid = check(
    optId(args?.doc_id, "doc_id"),
    optionalString(args?.url, "url"),
  );
  if (invalid) return invalid;

  const docId = args?.doc_id === undefined || args?.doc_id === null
    ? undefined
    : toIdNum(args.doc_id);
  const url = args?.url as string | undefined;
  if (url !== undefined && url.trim() === "") {
    return fail("url 不能为空", "url cannot be empty");
  }
  if (!docId && !url) {
    return fail("请提供 doc_id 或 url", "Provide doc_id or url");
  }
  if (docId && url) {
    return fail("doc_id 和 url 只能提供一个", "Provide only one of doc_id or url");
  }
  return { docId, url };
}
