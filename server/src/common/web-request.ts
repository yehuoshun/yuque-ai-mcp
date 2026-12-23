/**
 * common/web-request — 语雀 Web API 请求（Cookie 认证）
 *
 * 适用于 /api/mine/* 路径的 Web API，需要 Cookie 登录态。
 * 配置：config/config.json 中的 cookie、ctoken 字段；部分浏览器 Web API 还需要 login 字段
 *
 * 统一 mine 和 recycle 域共用的请求层，消除重复代码。
 */

import { loadConfig } from "./config.js";
import { USER_AGENT } from "./api-client.js";

function mcpError(msg: string): unknown {
  return {
    content: [{ type: "text" as const, text: msg }],
    isError: true,
  };
}

export async function webRequest(
  url: string,
  opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; referer?: string } = {},
): Promise<unknown> {
  const cfg = loadConfig();
  const cookie = cfg.cookie || "";
  const ctoken = cfg.ctoken || "";
  const login = cfg.login?.trim() || "";

  if (!cookie || !ctoken) {
    return mcpError(
      "此 API 需要 Cookie 登录态，请在 config/config.json 中配置 cookie 和 ctoken 字段。" +
      "获取方式：浏览器打开 yuque.com 登录 → F12 → Application → Cookies → 复制 _yuque_session 和 yuque_ctoken",
    );
  }

  // 只对语雀域名附带 Cookie/ctoken：本函数是唯一携带登录态的出口，
  // 一旦调用方传入外部 URL（例如文档正文里抽出的链接），凭据就会外泄。
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return mcpError(`无效 URL: ${url}`);
  }
  if (host !== "www.yuque.com" && !host.endsWith(".yuque.com")) {
    return mcpError(`拒绝向非语雀域名发送登录态: ${host}（webRequest 仅用于 yuque.com）`);
  }

  const headers: Record<string, string> = {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "Cookie": cookie,
    "Referer": opts.referer || "https://www.yuque.com/dashboard/books",
    "User-Agent": USER_AGENT,
    "X-Requested-With": "XMLHttpRequest",
    "x-csrf-token": ctoken,
  };
  // 语雀浏览器 Web API 的部分接口会校验当前登录名；不写死账号，交给用户配置。
  if (login) headers["x-login"] = login;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  let responseText = "";
  try {
    const res = await fetch(url, {
      method: opts.method || "GET",
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      redirect: "manual",
      signal: controller.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      return mcpError(JSON.stringify({
        error: "REDIRECT_BLOCKED",
        message: `语雀 Web API 禁止重定向 / Redirect blocked [${res.status}]`,
        status: res.status,
      }, null, 2));
    }

    responseText = await res.text();
    if (!res.ok) {
      let msg = `语雀 Web API 错误 [${res.status}]`;
      try {
        const err = JSON.parse(responseText);
        msg += `: ${err.message || responseText.slice(0, 200)}`;
      } catch {
        msg += `: ${responseText.slice(0, 200)}`;
      }
      return mcpError(msg);
    }
  } catch (err) {
    return mcpError(
      `网络请求失败: ${err instanceof Error ? err.message : String(err)}` +
      " / Network request failed",
    );
  } finally {
    clearTimeout(timer);
  }

  try {
    return JSON.parse(responseText);
  } catch (err) {
    return mcpError(
      `响应 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}` +
      " / Failed to parse response JSON",
    );
  }
}
