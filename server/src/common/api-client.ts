/**
 * api-client — 公共 HTTP 请求层
 *
 * 封装 fetch + 错误处理（含网络异常）+ 自动重试（429/5xx）+ 响应格式化，
 * 减少工具文件中的重复代码。
 * 重试策略：仅 GET/HEAD/OPTIONS 自动重试，指数退避 1s → 2s → 4s；429 可遵守至多 30 秒的 Retry-After。
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { loadConfig } from "./config.js";
import { handleApiError } from "./errors.js";

/** 最大重试次数 */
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

function isPublicIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && ((b === 168) || (b === 0 && (c === 0 || c === 2)))) return false;
  if (a === 198 && ((b >= 18 && b <= 19) || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function ipv6Bytes(address: string): number[] | null {
  let value = address.toLowerCase().split("%")[0];
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    const ipv4 = value.slice(lastColon + 1);
    if (!isIP(ipv4)) return null;
    const parts = ipv4.split(".").map(Number);
    value = `${value.slice(0, lastColon)}:${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if ([...head, ...tail].some(part => !/^[\da-f]{1,4}$/.test(part))) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const words = [...head, ...Array.from({ length: missing }, () => "0"), ...tail].map(part => parseInt(part, 16));
  return words.flatMap(word => [word >> 8, word & 0xff]);
}

function isPublicIp(address: string): boolean {
  if (isIP(address) === 4) return isPublicIpv4(address);
  if (isIP(address) !== 6) return false;
  const bytes = ipv6Bytes(address);
  if (!bytes) return false;
  // IPv4-compatible / IPv4-mapped IPv6 必须按内嵌 IPv4 的真实范围判断。
  if (bytes.slice(0, 10).every(b => b === 0) &&
      ((bytes[10] === 0 && bytes[11] === 0) || (bytes[10] === 0xff && bytes[11] === 0xff))) {
    return isPublicIpv4(bytes.slice(12).join("."));
  }
  // 仅接受全局单播 2000::/3；同时排除文档、6to4 与 Teredo 等特殊转换范围。
  if ((bytes[0] & 0xe0) !== 0x20) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return false;
  return true;
}

/**
 * 校验外部抓取 URL：仅 http/https、无 URL 凭据，且 DNS 返回的每一个地址都必须是公网地址。
 * 成功时返回解析后的 URL 和已校验 IP；调用方必须直接连接该 IP，避免 fetch 二次 DNS 解析造成重绑定。
 */
export type PublicHttpUrl = { ok: true; url: URL; address: string };
export type PublicHttpUrlValidation = PublicHttpUrl | { ok: false; error: string };

export async function validatePublicHttpUrl(raw: string): Promise<PublicHttpUrlValidation> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "URL 格式无效" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "URL 仅允许 http/https" };
  if (url.username || url.password) return { ok: false, error: "URL 不允许携带用户名或密码" };
  try {
    const hostname = url.hostname;
    const lookupHost = hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
    const addresses = await lookup(lookupHost, { all: true, verbatim: true });
    if (addresses.length === 0) return { ok: false, error: "URL 主机没有可用 DNS 地址" };
    const rejected = addresses.find(entry => !isPublicIp(entry.address));
    if (rejected) return { ok: false, error: `URL 主机解析到非公网地址: ${rejected.address}` };
    return { ok: true, url, address: addresses[0].address };
  } catch (err) {
    return { ok: false, error: `URL 主机 DNS 解析失败: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * 该请求是否幂等（可以安全重放）。
 * 只有 GET/HEAD/OPTIONS 能无副作用重试；POST/PUT/DELETE/PATCH 遇到任何状态码或网络异常
 * 都不自动重放，避免重复建文档、上传、修改或删除。
 */
function isIdempotent(options: RequestInit): boolean {
  const method = String(options.method ?? "GET").toUpperCase();
  return method === "GET" || method === "HEAD" || method === "OPTIONS";
}

/**
 * 读取响应体并解析 JSON。
 * 204 空 body（DELETE 成功常见）返回 null，避免 et.json() 抛 SyntaxError 被当成网络错误；
 * 非 JSON（网关 HTML 错误页）返回结构化 isError，明确标成「响应格式异常」而不是 NETWORK_ERROR。
 */
async function parseJsonResponse(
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

/**
 * 只有幂等请求可以自动重放。429 的 Retry-After 必须是合法的秒数或 HTTP 日期，
 * 且等待不超过 30 秒；否则直接返回原响应，让上层报告限流，绝不自行缩短等待后重放。
 */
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

/** API 调用结果的类型 guard：检查是否是 MCP error */
export function isErrorResult(
  result: unknown,
): result is { content: Array<{ type: "text"; text: string }>; isError: true } {
  return typeof result === "object" && result !== null && "isError" in result && result.isError === true;
}

/** 网络异常 → 结构化错误（避免未捕获异常炸到 AI 侧） */
function networkError(context: string, err: unknown): { content: Array<{ type: "text"; text: string }>; isError: true } {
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
function redirectError(res: Response, context: string): { content: Array<{ type: "text"; text: string }>; isError: true } {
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

/** 标准请求头（Token 认证） */
function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return { "X-Auth-Token": loadConfig().token, ...extra };
}

/** 构建完整 URL */
function buildUrl(path: string, params?: Record<string, string>): string {
  const url = `${loadConfig().api_base}${path}`;
  if (!params || Object.keys(params).length === 0) return url;
  const qs = new URLSearchParams(params);
  return `${url}?${qs}`;
}

/** GET 请求 */
export async function apiGet(
  path: string,
  params?: Record<string, string>,
  context?: string,
): Promise<unknown> {
  const ctx = context ?? `GET ${path}`;
  try {
    const url = buildUrl(path, params);
    const res = await fetchWithRetry(url, { headers: authHeaders() }, ctx);
    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return parseJsonResponse(res, ctx);
  } catch (err) {
    return networkError(ctx, err);
  }
}

/** POST 请求 */
export async function apiPost(
  path: string,
  body: Record<string, unknown>,
  context?: string,
): Promise<unknown> {
  const ctx = context ?? `POST ${path}`;
  try {
    const url = `${loadConfig().api_base}${path}`;
    const res = await fetchWithRetry(url, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    }, ctx);
    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return parseJsonResponse(res, ctx);
  } catch (err) {
    return networkError(ctx, err);
  }
}

/** PUT 请求 */
export async function apiPut(
  path: string,
  body: Record<string, unknown>,
  context?: string,
): Promise<unknown> {
  const ctx = context ?? `PUT ${path}`;
  try {
    const url = `${loadConfig().api_base}${path}`;
    const res = await fetchWithRetry(url, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    }, ctx);
    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return parseJsonResponse(res, ctx);
  } catch (err) {
    return networkError(ctx, err);
  }
}

/** DELETE 请求 */
export async function apiDelete(
  path: string,
  context?: string,
): Promise<unknown> {
  const ctx = context ?? `DELETE ${path}`;
  try {
    const url = `${loadConfig().api_base}${path}`;
    const res = await fetchWithRetry(url, {
      method: "DELETE",
      headers: authHeaders(),
    }, ctx);
    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return parseJsonResponse(res, ctx);
  } catch (err) {
    return networkError(ctx, err);
  }
}

/** 上传文件到语雀 CDN（FormData，不设 Content-Type 让浏览器自动设 boundary） */
export async function apiUpload(
  path: string,
  formData: FormData,
  context?: string,
): Promise<unknown> {
  const ctx = context ?? `UPLOAD ${path}`;
  try {
    const url = `${loadConfig().api_base}${path}`;
    const res = await fetchWithRetry(url, {
      method: "POST",
      headers: authHeaders(),
      body: formData,
    }, ctx);
    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return parseJsonResponse(res, ctx);
  } catch (err) {
    return networkError(ctx, err);
  }
}

/** 下载文件（返回 ArrayBuffer，用于导出文件下载） */
export async function apiDownload(
  path: string,
  params?: Record<string, string>,
  context?: string,
): Promise<ArrayBuffer | { content: Array<{ type: "text"; text: string }>; isError: true }> {
  const ctx = context ?? `DOWNLOAD ${path}`;
  try {
    const url = buildUrl(path, params);
    const res = await fetchWithRetry(url, { headers: authHeaders() }, ctx);
    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return res.arrayBuffer();
  } catch (err) {
    return networkError(ctx, err);
  }
}

/** POST 请求：支持 404 时 fallback 到备用路径（用于 user/group 端点自动切换） */
export async function apiPostWithFallback(
  path: string,
  fallbackPath: string,
  body: Record<string, unknown>,
  context?: string,
): Promise<unknown> {
  const ctx = context ?? `POST ${path}`;
  try {
    let url = `${loadConfig().api_base}${path}`;
    let res = await fetchWithRetry(url, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
    }, ctx);

    if (res.status === 404) {
      url = `${loadConfig().api_base}${fallbackPath}`;
      res = await fetchWithRetry(url, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
      }, ctx);
    }

    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return parseJsonResponse(res, ctx);
  } catch (err) {
    return networkError(ctx, err);
  }
}

/** GET 请求：支持 404 时 fallback 到备用路径 */
export async function apiGetWithFallback(
  path: string,
  fallbackPath: string,
  params?: Record<string, string>,
  context?: string,
): Promise<unknown> {
  const ctx = context ?? `GET ${path}`;
  try {
    const qs = params && Object.keys(params).length > 0
      ? `?${new URLSearchParams(params)}`
      : "";

    let url = `${loadConfig().api_base}${path}${qs}`;
    let res = await fetchWithRetry(url, { headers: authHeaders() }, ctx);

    if (res.status === 404) {
      url = `${loadConfig().api_base}${fallbackPath}${qs}`;
      res = await fetchWithRetry(url, { headers: authHeaders() }, ctx);
    }

    if (res.status >= 300 && res.status < 400) return redirectError(res, ctx);
    if (!res.ok) return handleApiError(res, ctx);
    return parseJsonResponse(res, ctx);
  } catch (err) {
    return networkError(ctx, err);
  }
}