/**
 * mine/update-book-stack — 移动知识库到指定分组（书架）
 *
 * 端点：PUT /api/mine/book_stack/move（Web API，Cookie 认证）
 * 职责：将指定知识库移动到目标分组（书架）下
 *
 * ⚠️ 2026-08-31 修复：旧实现用 PATCH /api/books/:book_id {stack_id}，
 * 返回成功但实际不生效。实测正确接口为 PUT /api/mine/book_stack/move，
 * body { targetStackId, targetBookIds: [bookId] }。
 */

import type { McpTool } from "../common/types.js";
import { isErrorResult } from "../common/api-client.js";
import { webRequest } from "../common/web-request.js";
import { MINE_BASE } from "./common.js";

export const mineUpdateBookStack: McpTool = {
  name: "yuque_update_book_stack",
  description:
    "移动知识库到指定分组（书架）。需要 cookie+ctoken 认证。PUT /api/mine/book_stack/move。常用于将知识库从一个分组（如预废弃）移到另一个分组（如废弃）。",

  inputSchema: {
    type: "object",
    properties: {
      book_id: {
        type: "number",
        description: "知识库 ID（数字，必填）",
      },
      stack_id: {
        type: "number",
        description: "目标分组 ID（书架 ID，必填）",
      },
    },
    required: ["book_id", "stack_id"],
  },

  async handler(args?: Record<string, unknown>) {
    const bookId = args?.book_id as number | undefined;
    const stackId = args?.stack_id as number | undefined;

    if (!bookId) {
      return {
        content: [{ type: "text" as const, text: "错误：book_id 是必填参数" }],
        isError: true,
      };
    }
    if (!stackId) {
      return {
        content: [{ type: "text" as const, text: "错误：stack_id 是必填参数" }],
        isError: true,
      };
    }

    const result = await webRequest(`${MINE_BASE}/book_stack/move`, {
      method: "PUT" as const,
      body: { targetStackId: stackId, targetBookIds: [bookId] },
    });

    if (isErrorResult(result)) return result;

    // move 接口成功/失败都返回 200+{}，无法从返回判断真实结果，
    // 因此回查 book_stacks 确认知识库真的落在目标分组（带重试）。
    // ⚠️ book_stacks 对每个分组只返回前 200 个知识库（单次返回窗口，不是容量上限）：目标分组已满
    // 200 时，移到末尾的知识库会落在返回窗口外，造成「实际成功却回报失败」。
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let attempt = 0; attempt < 3; attempt++) {
      await sleep(1500);
      const stacks = await webRequest(`${MINE_BASE}/book_stacks`);
      if (!isErrorResult(stacks)) {
        const data = (stacks as { data?: Array<{ id: number; books?: Array<{ id: number }> }> })?.data || [];
        const target = data.find((s) => s.id === stackId);
        if (target?.books?.some((b) => b.id === bookId)) {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    success: true,
                    message: `知识库 ${bookId} 已移动到分组 ${stackId}`,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
      }
    }

    return {
      content: [
        {
          type: "text" as const,
          text: `移动失败：知识库 ${bookId} 未出现在分组 ${stackId}（已重试 3 次）`,
        },
      ],
      isError: true,
    };
  },
};