/**
 * common/format/wrap — 通用包装器
 */

import { isErrorResult } from "../api-client.js";

/**
 * 对工具返回做格式化包装：
 * - 默认调 formatFn 裁剪
 * - 如果用户传了 raw=true，透传原始 JSON
 */
// formatFn 的入参由各 API 响应类型决定；wrapResult 在对应数据形态上调用它。
export function wrapResult<T>(
  data: unknown,
  formatFn?: (item: T) => unknown,
  raw?: boolean,
): string {
  if (raw) {
    return JSON.stringify(data, null, 2);
  }
  if (!formatFn) {
    return JSON.stringify(data, null, 2);
  }
  // 处理 { data: [...] } 列表结构
  const obj = data as Record<string, unknown>;
  if (obj?.data && Array.isArray(obj.data)) {
    const formatted = {
      ...(obj.meta ? { meta: obj.meta } : {}),
      data: obj.data.map(item => formatFn(item as T)),
    };
    return JSON.stringify(formatted, null, 2);
  }
  // 处理 { data: {...} } 单个对象
  if (obj?.data && typeof obj.data === "object" && !Array.isArray(obj.data)) {
    return JSON.stringify(formatFn(obj.data as T), null, 2);
  }
  // 处理纯数组（formatToc 等直接处理数组的 format 函数）
  if (Array.isArray(data)) {
    return JSON.stringify(formatFn(data as T), null, 2);
  }
  // 处理纯对象
  return JSON.stringify(formatFn(data as T), null, 2);
}

/**
 * 统一处理 API 调用结果：检查错误 → 格式化 → 包装 content 返回
 * 消除 32 处 handler 末尾重复的 isErrorResult + wrapResult 模式。
 */
export function handleApiCall<T>(
  data: unknown,
  formatFn?: (item: T) => unknown,
  raw?: boolean,
): { content: Array<{ type: "text"; text: string }> } | { content: Array<{ type: "text"; text: string }>; isError: true } {
  if (isErrorResult(data)) {
    return data;
  }
  return {
    content: [{ type: "text" as const, text: wrapResult(data, formatFn, raw) }],
  };
}
