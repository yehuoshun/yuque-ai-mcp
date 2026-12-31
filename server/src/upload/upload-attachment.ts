/**
 * upload/attachment — 上传文件到语雀 CDN（工具定义）
 *
 * 端点：POST /api/upload/attach（Web API，Cookie 认证）
 * 职责：上传图片/附件/视频到语雀 CDN，返回 CDN URL
 *
 * 上限（超级会员）：图片 50MB / 附件 2GB / 视频 2GB
 * 流式上传实现拆分在同目录 upload.ts（零依赖 multipart，防大文件 OOM）；
 * 内部超时 25 分钟；失败自动重试一次，再失败报错。
 */

import { statSync } from "fs";
import { basename } from "node:path";
import type { McpTool } from "../common/types.js";
import { loadConfig } from "../common/config.js";
import { requiredString, oneOf } from "../common/validate.js";
import { apiGet, isErrorResult, USER_AGENT } from "../common/api-client.js";
import { doUpload, checkExtension, LIMITS } from "./upload-attachment/upload.js";

export const uploadAttachment: McpTool = {
  name: "yuque_upload_attachment",
  description: "Upload a file to Yuque CDN (image≤50MB, attachment/video≤2GB, requires cookie+ctoken). Extension pre-check: only Yuque-supported formats allowed (official list: https://www.yuque.com/yuque/gpvawt/ca13hg), unsupported extensions rejected with a friendly error (pack into zip first). POST /upload/attach. 详见 references/api/upload_api.md",

  inputSchema: {
    type: "object",
    properties: {
      file_path: { type: "string", description: "Local file path (required)" },
      type: { type: "string", description: "File type: image, attachment, video, default attachment" },
      user_id: { type: "string", description: "User ID, auto-detected from token if omitted" },
    },
    required: ["file_path"],
  },

  async handler(args) {
    // @validate
    const __v = requiredString(args?.file_path, "file_path")
      || oneOf(args?.type, "type", ["image", "attachment", "video"]);
    if (__v) return __v;
    const cfg = loadConfig();
    const filePath = args?.file_path as string;
    const type = (args?.type as string) || "attachment";
    const cookie = cfg.cookie || "";
    const ctoken = cfg.ctoken || "";

    if (!cookie || !ctoken) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: "MISSING_COOKIE",
                message:
                  "文件上传需要 Cookie 登录态，请在 config/config.json 中配置 cookie 和 ctoken 字段 / File upload requires Cookie auth. Please configure cookie and ctoken in config/config.json." +
                  "获取方式：浏览器打开 yuque.com 登录 → F12 → Application → Cookies → 复制 _yuque_session 和 yuque_ctoken",
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }

    // 扩展名预检（本地拦截，不浪费网络请求）
    const preFileName = basename(filePath) || "file";
    const badExt = checkExtension(preFileName);
    if (badExt) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: "EXT_NOT_ALLOWED",
                message: `语雀不支持 .${badExt} 扩展名，请打包成 zip 后上传 / Extension .${badExt} is not in Yuque's supported list, please pack it into a zip and retry`,
                file: preFileName,
                reference: "https://www.yuque.com/yuque/gpvawt/ca13hg",
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }

    // 文件大小预检（stat 先行，不读文件；流式上传在 doUpload 内建流）
    let fileName: string;
    try {
      fileName = basename(filePath) || "file";
      const sizeMB = statSync(filePath).size / 1024 / 1024;
      const limit = LIMITS[type] || LIMITS.attachment;
      if (sizeMB > limit.max) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  error: "FILE_TOO_LARGE",
                  message: `${type} 文件过大 (${sizeMB.toFixed(1)}MB)，${type} 上限 ${limit.label}`,
                  path: filePath,
                },
                null,
                2,
              ),
            },
          ],
          isError: true,
        };
      }
    } catch (e: unknown) {
      const err = e as Error;
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                error: "FILE_NOT_FOUND",
                message: `文件不存在或无法读取: ${filePath}`,
                detail: err.message,
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }

    // 获取 user_id：传了直接用，没传自动获取
    let userId = (args?.user_id as string) || "";
    if (!userId) {
      try {
        const userData = await apiGet("/user", undefined, "Get user for upload");
        if (!isErrorResult(userData)) {
          userId = String((userData as { data: { id: number } }).data.id);
        } else {
          return {
            content: [{ type: "text" as const, text: JSON.stringify({
              error: "USER_ID_FETCH_FAILED",
              message: "无法获取用户 ID，请检查 token 是否有效，或手动传入 user_id 参数 / Failed to get user ID. Check your token or pass user_id manually.",
              detail: userData,
            }, null, 2) }],
            isError: true,
          };
        }
      } catch (e) {
        return {
          content: [{ type: "text" as const, text: JSON.stringify({
            error: "USER_ID_FETCH_FAILED",
            message: "获取用户 ID 时发生网络错误 / Network error while fetching user ID",
            detail: e instanceof Error ? e.message : String(e),
          }, null, 2) }],
          isError: true,
        };
      }
    }

    // 上传 + 失败重试一次（4xx 客户端错误不重试——重试结果一样）
    let lastResult: { ok: boolean; result: Record<string, unknown> } = { ok: false, result: { error: "NO_ATTEMPT", message: "上传未执行" } };
    for (let attempt = 0; attempt < 2; attempt++) {
      lastResult = await doUpload(filePath, fileName, type, userId, cookie, ctoken);
      if (lastResult.ok) {
        return {
          content: [{ type: "text" as const, text: JSON.stringify(lastResult.result, null, 2) }],
        };
      }
      // 4xx 是客户端错误（鉴权失败/参数错误），重试无意义
      const status = lastResult.result.status as number | undefined;
      if (status && status >= 400 && status < 500) break;
    }

    // 两次都失败
    return {
      content: [{ type: "text" as const, text: JSON.stringify(lastResult.result, null, 2) }],
      isError: true,
    };
  },
};
