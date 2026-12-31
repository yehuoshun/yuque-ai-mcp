/**
 * response — 响应解析与结构化错误
 *
 * JSON 解析（空 body / 非 JSON 的处理）、MCP error 类型 guard、
 * 网络异常与重定向拒绝的结构化错误构造。
 */

/**
 * 读取响应体并解析 JSON。
 * 204 空 body（DELETE 成功常见）返回 null，避免 res.json() 抛 SyntaxError 被当成网络错误；
 * 非 JSON（网关 HTML 错误页）返回结构化 isError，明确标成「响应格式异常」而不是 NETWORK_ERROR。
 */
export async function parseJsonResponse(
  res: Response,
  context: string,
): Promise<unknown | { content: Array<{ type: "text"; text: string }>; isError: true }> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          error: "INVALID_RESPONSE",
          message: `响应不是合法 JSON / Response is not valid JSON: ${context}`,
          status: res.status,
          body: text.slice(0, 200),
        }, null, 2),
      }],
      isError: true,
    };
  }
}

/** API 调用结果的类型 guard：检查是否是 MCP error */
export function isErrorResult(
  result: unknown,
): result is { content: Array<{ type: "text"; text: string }>; isError: true } {
  return typeof result === "object" && result !== null && "isError" in result && result.isError === true;
}

/** 网络异常 → 结构化错误（避免未捕获异常炸到 AI 侧） */
export function networkError(context: string, err: unknown): { content: Array<{ type: "text"; text: string }>; isError: true } {
  const message = err instanceof Error ? err.message : String(err);
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        error: "NETWORK_ERROR",
        message: `网络请求失败 / Network request failed: ${context}`,
        detail: message,
        hint: "请检查网络连接、api_base 配置或语雀服务状态 / Check network, api_base config, or Yuque service status",
      }, null, 2),
    }],
    isError: true as const,
  };
}

/** 重定向一律显式拒绝，不返回攻击者控制的 Location 内容。 */
export function redirectError(res: Response, context: string): { content: Array<{ type: "text"; text: string }>; isError: true } {
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({
        error: "REDIRECT_BLOCKED",
        message: `禁止重定向 / Redirect blocked: ${context}`,
        status: res.status,
      }, null, 2),
    }],
    isError: true as const,
  };
}
