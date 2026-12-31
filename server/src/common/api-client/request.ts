/**
 * request — 语雀 API 端点请求方法
 *
 * GET/POST/PUT/DELETE/上传/下载及 404 fallback 变体，
 * 统一走 fetchWithRetry + 结构化错误处理。
 */

import { loadConfig } from "../config.js";
import { handleApiError } from "../errors.js";
import { fetchWithRetry } from "./retry.js";
import { parseJsonResponse, networkError, redirectError } from "./response.js";

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return { "X-Auth-Token": loadConfig().token, ...extra };
}

/** 构建完整 URL */
export function buildUrl(path: string, params?: Record<string, string>): string {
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