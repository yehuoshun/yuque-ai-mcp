/**
 * retry — fetch 自动重试层
 *
 * 仅幂等请求（GET/HEAD/OPTIONS）自动重试；429 遵守合法且不超过 30 秒的
 * Retry-After；指数退避 1s → 2s → 4s；统一禁止跟随重定向。
 */

const MAX_RETRIES = 3;
/** 429 Retry-After 最多允许等待 30 秒；非法或超长值直接放弃重试。 */
const MAX_RETRY_AFTER_MS = 30_000;

/** 统一 User-Agent */
export const USER_AGENT = "Mozilla/5.0 (compatible; YuqueMCP/1.0; +https://github.com/yehuoshun/yuque-ai-mcp)";

/** 基延迟（ms） */
const BASE_DELAY = 1000;

/** 单次请求超时（ms） */
const REQUEST_TIMEOUT = 30_000;

/** 是否应该重试：网络异常、429、5xx */
function shouldRetry(res: Response | null): boolean {
  if (!res) return true; // 网络异常
  return res.status === 429 || (res.status >= 500 && res.status < 600);
}

/** 等待 N ms */
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isIdempotent(options: RequestInit): boolean {
  const method = String(options.method ?? "GET").toUpperCase();
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

function retryDelayMs(res: Response, attempt: number): number | null {
  if (res.status === 429) {
    const retryAfter = res.headers.get("Retry-After");
    if (retryAfter !== null) {
      const value = retryAfter.trim();
      let delay: number;
      if (/^\d+$/.test(value)) {
        delay = Number(value) * 1000;
      } else {
        const date = Date.parse(value);
        if (!Number.isFinite(date)) return null;
        delay = Math.max(0, date - Date.now());
      }
      return Number.isFinite(delay) && delay <= MAX_RETRY_AFTER_MS ? delay : null;
    }
  }
  return BASE_DELAY * Math.pow(2, attempt - 1);
}

/** 执行 fetch 并自动重试；所有调用统一禁止跟随重定向。 */
export async function fetchWithRetry(
  url: string,
  options: RequestInit,
  context: string,
  attempt = 1,
  timeoutMs = REQUEST_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // 统一禁止重定向：认证请求不得把自定义认证头带给其他源，外部抓取也不能借重定向绕过 URL 校验。
    const res = await fetch(url, { ...options, redirect: "manual", signal: controller.signal });
    // 非幂等请求无论状态码或网络异常都不自动重放，避免重复建文档、上传或修改。
    const retryable = isIdempotent(options) && shouldRetry(res);
    const delay = retryable ? retryDelayMs(res, attempt) : null;
    if (retryable && delay !== null && attempt <= MAX_RETRIES) {
      // 重试日志仅在 DEBUG 环境变量设置时输出
      if (process.env.DEBUG) console.error(`[RETRY] ${context} 第 ${attempt} 次失败 (${res.status})，${delay}ms 后重试`);
      await res.body?.cancel();
      await sleep(delay);
      return fetchWithRetry(url, options, context, attempt + 1, timeoutMs);
    }
    return res;
  } catch (err) {
    // 网络异常/超时时无法确认写请求是否已落库，非幂等请求直接抛出，不重放
    if (isIdempotent(options) && attempt <= MAX_RETRIES) {
      const delay = BASE_DELAY * Math.pow(2, attempt - 1);
      if (process.env.DEBUG) console.error(`[RETRY] ${context} 第 ${attempt} 次网络异常，${delay}ms 后重试`);
      await sleep(delay);
      return fetchWithRetry(url, options, context, attempt + 1, timeoutMs);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}