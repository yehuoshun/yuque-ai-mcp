/**
 * board/get — 获取文档中的画板资源
 *
 * 端点：GET /api/v2/yfm/boards
 */

import type { McpTool } from "../common/types.js";
import { apiGet } from "../common/api-client.js";
import { handleApiCall } from "../common/format.js";
import { requiredString, check } from "../common/validate.js";
import { resolveBoardDocument } from "./common.js";

export const boardGet: McpTool = {
  name: "yuque_get_board",
  description: "Get board resource JSON DSL and summary stats from a document. GET /yfm/boards. 详见 references/api/board_api.md",

  inputSchema: {
    type: "object",
    properties: {
      doc_id: { type: ["string", "number"], description: "Document ID (mutually exclusive with url). number 或数字字符串都接受" },
      url: { type: "string", description: "Document URL (mutually exclusive with doc_id)" },
      resource_id: { type: "string", description: "Board resource ID (required, extract the ID part from board://<resource_id>)" },
    },
    required: ["resource_id"],
  },

  async handler(args) {
    // @validate
    const __v = check(
      requiredString(args?.resource_id, "resource_id"),
    );
    if (__v) return __v;
    const target = resolveBoardDocument(args);
    if ("isError" in target) return target;
    const { docId, url } = target;
    const resourceId = args?.resource_id as string;

    const params: Record<string, string> = { resource_type: "board", src: resourceId };
    if (docId) params.doc_id = String(docId);
    if (url) params.url = url;

    const data = await apiGet("/yfm/boards", params, "Get board");
    return handleApiCall(data, undefined);
  },
};