/**
 * mine/sort-book-stack — 排序分组（书架）内知识库
 *
 * 端点：PUT /api/mine/book_stack/move（Web API，Cookie 认证）
 * 职责：按传入的有序 targetBookIds 重新排列分组内的知识库。
 * 语雀无独立排序接口，实测 move 接口传有序 book_ids 列表时，
 * 顺序即最终 rank（2026-08-31 验证）。
 */

import type { McpTool } from "../common/types.js";
import { isErrorResult, sleep } from "../common/api-client.js";
import { webRequest } from "../common/web-request.js";
import { reqId } from "../common/validate.js";
import { MINE_BASE } from "./common.js";

export const mineSortBookStack: McpTool = {
  name: "yuque_sort_book_stack",
  description:
    "排序分组（书架）内知识库顺序。需要 cookie+ctoken 认证。PUT /api/mine/book_stack/move，传有序 targetBookIds（数组顺序即最终排序）。常用于把分组内知识库按期望顺序重排。",

  inputSchema: {
    type: "object",
    properties: {
      stack_id: {
        type: ["string", "number"],
        description: "目标分组 ID（书架 ID，必填）。number 或数字字符串都接受",
      },
      book_ids: {
        type: "array",
        items: { type: "number" },
        maxItems: 200,
        description: "排序后的知识库 ID 数组（按期望顺序排列，必填，最多 200 个）",
      },
    },
    required: ["stack_id", "book_ids"],
  },

  async handler(args?: Record<string, unknown>) {
    // @validate
    const __v = reqId(args?.stack_id, "stack_id");
    if (__v) return __v;
    const stackId = args!.stack_id as number | string;
    const bookIds = args?.book_ids as number[] | undefined;

    if (!Array.isArray(bookIds) || bookIds.length === 0) {
      return {
        content: [{ type: "text" as const, text: "错误：book_ids 是必填参数，且不能为空数组" }],
        isError: true,
      };
    }
    if (bookIds.length > 200) {
      return {
        content: [{ type: "text" as const, text: "错误：book_ids 最多 200 个" }],
        isError: true,
      };
    }

    const result = await webRequest(`${MINE_BASE}/book_stack/move`, {
      method: "PUT" as const,
      body: { targetStackId: stackId, targetBookIds: bookIds },
    });

    if (isErrorResult(result)) return result;

    // move 接口成功/失败都返回 200+{}，无法从返回判断真实结果，
    // 因此回查 book_stacks 确认所有知识库都落在目标分组（带重试）。
    // ⚠️ book_stacks 对每个分组只返回前 200 个知识库（单次返回窗口，不是容量上限）：分组里排在
    // 200 名之后的知识库取不到，会被误判为「成员不齐」。
    let got = new Set<number>();
    let actualOrder: number[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      await sleep(1500);
      const stacks = await webRequest(`${MINE_BASE}/book_stacks`);
      if (!isErrorResult(stacks)) {
        const data = (stacks as { data?: Array<{ id: number; books?: Array<{ id: number }> }> })?.data || [];
        const target = data.find((s) => s.id === stackId);
        actualOrder = (target?.books || []).map((b) => b.id);
        got = new Set(actualOrder);
        // 成员齐了不代表顺序生效：move 接口只回 200，不校验顺序就会把「没排序」报成「已排序」
        if (bookIds.every((id) => got.has(id))) {
          const positions = bookIds.map((id) => actualOrder.indexOf(id));
          const inOrder = positions.every((p, idx) => idx === 0 || p > positions[idx - 1]);
          if (inOrder) return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    success: true,
                    message: `分组 ${stackId} 内 ${bookIds.length} 个知识库已按传入顺序排序`,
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

    const missing = bookIds.filter((id) => !got.has(id));
    const message = missing.length > 0
      ? `移动失败：分组 ${stackId} 内缺少部分知识库（已重试 3 次），缺失: ${missing.join(", ")}`
      : `排序未生效：分组 ${stackId} 内成员都在，但顺序与传入不一致；实际顺序: ${actualOrder.join(", ")}（move 接口只回 200，需上游支持排序）`;
    return {
      content: [{ type: "text" as const, text: message }],
      isError: true,
    };
  },
};