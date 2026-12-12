/**
 * statistic/common — 统计数据工具共用逻辑
 *
 * book/doc/member-statistics 三个工具的 handler 高度同构，
 * 仅 endpoint 和可选过滤参数不同，抽出公共函数去重。
 */

import { apiGet } from "../common/api-client.js";
import { handleApiCall } from "../common/format.js";
import { requiredString } from "../common/validate.js";
import type { McpTool } from "../common/types.js";

interface GroupStatsOptions {
  /** API 端点子路径，如 "books" / "docs" / "members" */
  endpoint: string;
  /** 操作描述 */
  label: string;
  /** 额外可选参数提取：从 args 取出附加到 params 的字段 */
  extraParams?: (args: Record<string, unknown>, params: Record<string, string>) => void;
}

/** 通用团队统计查询 handler */
export function groupStatsHandler(opts: GroupStatsOptions): McpTool["handler"] {
  return async (args) => {
    const __v = requiredString(args?.login, "login");
    if (__v) return __v;
    const login = args?.login as string;
    const range = (args?.range as number) ?? 0;
    const page = (args?.page as number) ?? 1;
    const limit = (args?.limit as number) ?? 10;
    const sortField = args?.sortField as string | undefined;
    const sortOrder = (args?.sortOrder as string) ?? "desc";

    const params: Record<string, string> = {
      range: String(range), page: String(page),
      limit: String(Math.min(limit, 20)), sortOrder,
    };
    if (sortField) params.sortField = sortField;
    opts.extraParams?.(args as Record<string, unknown>, params);

    const data = await apiGet(`/groups/${login}/statistics/${opts.endpoint}`, params, opts.label);
    return handleApiCall(data, undefined);
  };
}
