/**
 * board/update — 更新文档中的画板资源
 *
 * 端点：PUT /api/v2/yfm/boards
 */

import type { McpTool } from "../common/types.js";
import { apiPut } from "../common/api-client.js";
import { handleApiCall } from "../common/format.js";
import { requiredString, check, optionalString, fail } from "../common/validate.js";
import { resolveBoardDocument } from "./common.js";

export const boardUpdate: McpTool = {
  name: "yuque_update_board",
  description: "Update a board resource (text or dsl, choose one). PUT /yfm/boards. 详见 references/api/board_api.md",

  inputSchema: {
    type: "object",
    properties: {
      doc_id: { type: ["string", "number"], description: "Document ID (mutually exclusive with url). number 或数字字符串都接受" },
      url: { type: "string", description: "Document URL (mutually exclusive with doc_id)" },
      resource_id: { type: "string", description: "Board resource ID (required, extract from board://<resource_id>)" },
      text: { type: "string", description: "New textual DSL content (mutually exclusive with dsl)" },
      dsl: { type: "string", description: "New JSON DSL object (mutually exclusive with text), sent as JSON" },
    },
    required: ["resource_id"],
  },

  async handler(args) {
    // @validate
    const __v = check(
      requiredString(args?.resource_id, "resource_id"),
      optionalString(args?.text, "text"),
      optionalString(args?.dsl, "dsl"),
    );
    if (__v) return __v;
    const target = resolveBoardDocument(args);
    if ("isError" in target) return target;
    const { docId, url } = target;
    const resourceId = args?.resource_id as string;
    const text = args?.text as string | undefined;
    const dslRaw = args?.dsl as string | undefined;

    if (!text && !dslRaw) {
      return fail("请提供 text 或 dsl（二选一）", "Provide text or dsl (choose one)");
    }
    if (text !== undefined && dslRaw !== undefined) {
      return fail("text 和 dsl 只能提供一个", "Provide only one of text or dsl");
    }

    const payload: Record<string, unknown> = { resource_type: "board", src: resourceId };
    if (docId) payload.doc_id = docId;
    if (url) payload.url = url;
    if (text !== undefined) {
      payload.text = text;
    } else if (dslRaw !== undefined) {
      try { payload.dsl = JSON.parse(dslRaw); } catch { payload.dsl = dslRaw; }
    }

    const data = await apiPut("/yfm/boards", payload, "Update board");
    return handleApiCall(data, undefined);
  },
};