/**
 * board/create — 在文档中创建画板资源
 *
 * 端点：POST /api/v2/yfm/boards
 */

import type { McpTool } from "../common/types.js";
import { apiPost } from "../common/api-client.js";
import { handleApiCall } from "../common/format.js";
import { check, requiredString, oneOf } from "../common/validate.js";
import { resolveBoardDocument } from "./common.js";

const BOARD_TYPES = ["mindmap", "flowchart", "architecturediagram"] as const;

export const boardCreate: McpTool = {
  name: "yuque_create_board",
  description: "Create a board resource (mindmap/flowchart/architecture diagram) in a document. POST /yfm/boards. 详见 references/api/board_api.md",

  inputSchema: {
    type: "object",
    properties: {
      doc_id: { type: ["string", "number"], description: "Document ID (mutually exclusive with url). number 或数字字符串都接受" },
      url: { type: "string", description: "Document URL (mutually exclusive with doc_id)" },
      type: { type: "string", enum: [...BOARD_TYPES], description: "Board type (required): mindmap, flowchart, architecturediagram" },
      dsl: { type: "string", description: "Board DSL text content (required), format depends on type" },
      insert_after_lake_id: { type: "string", description: "Insert after specified Lake node, appends to document end if omitted" },
    },
    required: ["type", "dsl"],
  },

  async handler(args) {
    // @validate
    const __v = check(
      requiredString(args?.type, "type"),
      requiredString(args?.dsl, "dsl"),
      oneOf(args?.type, "type", BOARD_TYPES),
    );
    if (__v) return __v;
    const target = resolveBoardDocument(args);
    if ("isError" in target) return target;
    const { docId, url } = target;
    const type = args?.type as string;
    const dsl = args?.dsl as string;
    const insertAfter = args?.insert_after_lake_id as string | undefined;

    const payload: Record<string, unknown> = { resource_type: "board", type, dsl };
    if (docId) payload.doc_id = docId;
    if (url) payload.url = url;
    if (insertAfter) payload.insert_after_lake_id = insertAfter;

    const data = await apiPost("/yfm/boards", payload, "Create board");
    return handleApiCall(data, undefined);
  },
};