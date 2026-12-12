/**
 * statistic/docs — 团队文档统计数据
 *
 * 端点：GET /api/v2/groups/:login/statistics/docs
 */

import type { McpTool } from "../common/types.js";
import { groupStatsHandler } from "./common.js";


export const docStatistics: McpTool = {
  name: "yuque_get_doc_statistics",
  description: "Get group document statistics. GET /groups/:login/statistics/docs. 详见 references/api/statistic_api.md",

  inputSchema: {
    type: "object",
    properties: {
      login: { type: "string", description: "Group login or ID (required)" },
      bookId: { type: ["string", "number"], description: "Filter by repository ID. number 或数字字符串都接受" },
      name: { type: "string", description: "Filter by document name" },
      range: { type: "number", description: "Date range: 0=all, 30=last 30 days, 365=last year (default 0)" },
      page: { type: "number", description: "Page number, default 1" },
      limit: { type: "number", description: "Page size, max 20, default 10" },
      sortField: { type: "string", description: "Sort field: content_updated_at, word_count, read_count, like_count, comment_count, created_at" },
      sortOrder: { type: "string", description: "Sort order: desc (default) / asc" },
    },
    required: ["login"],
  },

  handler: groupStatsHandler({
    endpoint: "docs",
    label: "Get doc stats",
    extraParams(args, params) {
      const bookId = args.bookId as number | string | undefined;
      const name = args.name as string | undefined;
      if (bookId !== undefined) params.bookId = String(bookId);
      if (name) params.name = name;
    },
  }),
};