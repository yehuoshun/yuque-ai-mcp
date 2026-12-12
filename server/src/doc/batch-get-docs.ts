/**
 * doc/batch-get — 批量获取文档详情
 *
 * 并发 GET /api/v2/repos/:book_id/docs/:id
 * 只读操作，不涉及写
 */

import type { McpTool } from "../common/types.js";
import { apiGet, isErrorResult } from "../common/api-client.js";
import { requiredString, check, idsArgToArray, optionalBoolean } from "../common/validate.js";
import { formatDoc, wrapResult } from "../common/format.js";


export const docBatchGet: McpTool = {
  name: "yuque_batch_get_docs",
  description: "Batch get document details (concurrent GET, read-only, max 20). 详见 references/api/doc_api.md",

  inputSchema: {
    type: "object",
    properties: {
      book_id: {
        type: "string",
        description: "Repository ID (numeric) or namespace like group/book_slug (required, shared for all docs)",
      },
      ids: {
        type: "array",
        items: {},
        description: "Document IDs as array, e.g. [123,456] or [\"slug-a\",\"slug-b\"] (required, max 20)",
      },
      raw: {
        type: "boolean",
        description: "Return raw full JSON (default false, returns trimmed fields)",
      },
    },
    required: ["book_id", "ids"],
  },

  async handler(args) {
    const bookId = args?.book_id as string;
    const idsRaw = args?.ids;
    const raw = args?.raw as boolean | undefined;

    // 校验
    const v = check(
      requiredString(bookId, "book_id"),
      optionalBoolean(args?.raw, "raw"),
    );
    if (v) return v;

    const idsResult = idsArgToArray(idsRaw);
    if (!Array.isArray(idsResult)) return idsResult;
    const ids = idsResult;

    if (ids.length === 0) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({
          error: "ids 不能为空数组 / ids must be a non-empty array",
          hint: "zh/en",
        }, null, 2) }],
        isError: true,
      };
    }
    if (ids.length > 20) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({
          error: "ids 最多 20 个 / ids max 20",
          hint: "zh/en",
        }, null, 2) }],
        isError: true,
      };
    }

    // 并发获取，复用 formatDoc + wrapResult（与其他 doc 工具统一管道）
    type FetchResult =
      | { id: string | number; ok: true; data: string }
      | { id: string | number; error: true; detail: unknown };
    const results: FetchResult[] = await Promise.all(
      ids.map(async (id): Promise<FetchResult> => {
        try {
          const data = await apiGet(
            `/repos/${bookId}/docs/${encodeURIComponent(String(id))}`,
            undefined,
            `Get doc ${id}`
          );
          if (isErrorResult(data)) return { id, error: true, detail: data };
          return { id, ok: true, data: wrapResult(data, formatDoc, raw) };
        } catch (err) {
          return { id, error: true, detail: err };
        }
      })
    );

    // 组装结果
    const output: Record<string, unknown> = {};
    const errors: Array<{ id: string | number; detail: unknown }> = [];

    for (const r of results) {
      if ("error" in r) {
        errors.push({ id: r.id, detail: r.detail });
      } else if (r.ok && r.data) {
        // wrapResult 返回的是 JSON 字符串，直接塞进响应会被外层 stringify 二次转义
        const payload = r.data;
        output[String(r.id)] = typeof payload === "string" ? JSON.parse(payload) : payload;
      }
    }

    const response: Record<string, unknown> = { total: ids.length, ok: Object.keys(output).length };
    if (Object.keys(output).length > 0) response.docs = output;
    if (errors.length > 0) response.errors = errors;

    return {
      content: [{ type: "text" as const, text: JSON.stringify(response, null, 2) }],
    };
  },
};