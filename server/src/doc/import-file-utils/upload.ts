/**
 * doc/import-file-utils/upload — 上传文件到语雀 CDN
 *
 * 图片与附件的请求只差 `type` 参数和重试标签，逻辑完全一致，集中在这里避免两处各改一半。
 */

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { apiGet, isErrorResult, fetchWithRetry, USER_AGENT } from "../../common/api-client.js";

/**
 * 上传文件到语雀 CDN。
 */
async function uploadToCdn(
  filePath: string,
  cookie: string,
  ctoken: string,
  userId: string,
  type: "image" | "attachment",
  label: string,
): Promise<{ ok: boolean; url: string; error?: string }> {
  try {
    const buffer = readFileSync(filePath);
    const fileName = basename(filePath);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(buffer)]), fileName);

    const url = `https://www.yuque.com/api/upload/attach?attachable_type=User&attachable_id=${userId}&type=${type}&ctoken=${ctoken}`;

    const res = await fetchWithRetry(url, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "x-csrf-token": ctoken,
        Referer: "https://www.yuque.com/",
        Origin: "https://www.yuque.com",
        "User-Agent": USER_AGENT,
      },
      body: form,
    }, `${label}: ${fileName}`);

    if (!res.ok) {
      const text = await res.text();
      return { ok: false, url: "", error: `HTTP ${res.status}: ${text.slice(0, 100)}` };
    }

    const data = await res.json() as { data?: { filekey?: string }; filekey?: string };
    const filekey = data?.data?.filekey || data?.filekey || "";
    const cdnUrl = filekey ? `https://cdn.nlark.com/${filekey}` : "";

    return { ok: !!cdnUrl, url: cdnUrl, error: cdnUrl ? undefined : "No filekey in response" };
  } catch (err) {
    return {
      ok: false,
      url: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 取当前登录用户 id，作为上传接口的 attachable_id。
 * 以前失败时被静默置空继续上传：URL 里出现 `attachable_id=`，排查时看不出
 * 真正的根因（是 /user 没取到，还是上传接口本身报错），所以这里把失败原样返回。
 */
export async function fetchUserIdForUpload(): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  try {
    const userData = await apiGet("/user", undefined, "Get user for upload");
    if (isErrorResult(userData)) {
      const detail = JSON.stringify(userData.content?.[0]?.text ?? userData).slice(0, 200);
      return { ok: false, error: `获取用户信息失败（上传需要 user_id）: ${detail}` };
    }
    const id = (userData as { data?: { id?: unknown } }).data?.id;
    if (id === undefined || id === null || id === "") {
      // 以前 String(undefined) 会得到字符串 "undefined"，被当成合法 id 拼进 URL
      return { ok: false, error: "获取用户信息失败（上传需要 user_id）: 响应里没有 data.id" };
    }
    return { ok: true, userId: String(id) };
  } catch (err) {
    return { ok: false, error: `获取用户信息失败（上传需要 user_id）: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** 上传图片（type=image） */
export function uploadImage(
  filePath: string,
  cookie: string,
  ctoken: string,
  userId: string,
): Promise<{ ok: boolean; url: string; error?: string }> {
  return uploadToCdn(filePath, cookie, ctoken, userId, "image", "Upload image");
}

/** 上传附件（type=attachment） */
export function uploadAttachmentFile(
  filePath: string,
  cookie: string,
  ctoken: string,
  userId: string,
): Promise<{ ok: boolean; url: string; error?: string }> {
  return uploadToCdn(filePath, cookie, ctoken, userId, "attachment", "Upload attachment");
}
