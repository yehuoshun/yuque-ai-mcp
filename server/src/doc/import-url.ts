/**
 * doc/import-url — 从网页 URL 导入内容到语雀
 *
 * 职责：Agent 传 url + book_id + paths → 工具抓取网页 → 清洗 HTML → 创建文档 → 挂载 TOC
 *
 * HTML 清洗逻辑在 common/html-cleaner.ts，本工具只做编排。
 */

import type { McpTool } from "../common/types.js";
import { USER_AGENT, validatePublicHttpUrl, type PublicHttpUrl } from "../common/api-client.js";
import { requiredString, check, idsArgToArray } from "../common/validate.js";
import { appendSourceLink } from "../common/copy-common.js";
import { createDocUnderPath } from "./import-file-utils.js";
import { extractAndCleanContent, appendSourceLinkByFormat } from "../common/html-cleaner.js";
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

class ImportTooLargeError extends Error {}

function importFetchError(code: string, message: string, url: string): {
  content: Array<{ type: "text"; text: string }>;
  isError: true;
} {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ error: code, message, url }, null, 2) }],
    isError: true as const,
  };
}

type PublicResponse = {
  status: number;
  headers: IncomingHttpHeaders;
  stream: IncomingMessage;
  deadline: NodeJS.Timeout;
};

/** 直接连接已校验 IP；原域名只用于 Host 和 TLS SNI/证书校验，绝不做第二次 DNS。 */
function requestPublicUrl(target: PublicHttpUrl): Promise<PublicResponse> {
  const { url, address } = target;
  const hostname = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request({
      protocol: url.protocol,
      hostname: address,
      port: url.port ? Number(url.port) : (url.protocol === "https:" ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        "Host": url.host,
      },
      // HTTPS 仍按原域名校验证书，不允许因固定 IP 连接而关闭校验。
      servername: isIP(hostname) ? undefined : hostname,
      rejectUnauthorized: true,
    }, res => {
      resolve({
        status: res.statusCode ?? 0,
        headers: res.headers,
        stream: res,
        deadline,
      });
    });
    // 绝对 30 秒 deadline 覆盖连接、响应头和正文读取，防止 slow trickle 永久占用任务。
    const deadline = setTimeout(() => req.destroy(new Error("抓取 URL 超过 30 秒总时限")), 30_000);
    req.once("error", err => {
      clearTimeout(deadline);
      reject(err);
    });
    req.end();
  });
}

/** 流式读取响应并在超过上限时断开连接，避免仅靠 Content-Length 被绕过。 */
async function readLimitedText(stream: IncomingMessage, deadline: NodeJS.Timeout): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.byteLength;
      if (total > MAX_IMPORT_BYTES) {
        stream.destroy();
        throw new ImportTooLargeError(`响应正文超过 ${MAX_IMPORT_BYTES} 字节上限`);
      }
      chunks.push(buffer);
    }
  } finally {
    clearTimeout(deadline);
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

export const docImportUrl: McpTool = {
  name: "yuque_import_url",
  description: "Import content from a web URL into Yuque. Fetches page, extracts readable content, creates doc. 详见 references/api/extended_api.md",

  inputSchema: {
    type: "object",
    properties: {
      book_id: {
        type: "string",
        description: "Target repository ID or namespace (required)",
      },
      url: {
        type: "string",
        description: "Web page URL to import (required)",
      },
      paths: {
        type: "array",
        items: { type: "string" },
        description: "Directory paths, e.g. [\"收集/技术文章\"]. 1-5 paths (required)",
      },
      title: {
        type: "string",
        description: "Document title, defaults to page title",
      },
      format: {
        type: "string",
        description: "Content format: markdown / html, defaults to markdown",
      },
    },
    required: ["book_id", "url", "paths"],
  },

  async handler(args) {
    const bookId = args?.book_id as string;
    const url = args?.url as string;
    const format = (args?.format as string) || "markdown";

    // 校验
    const __v = check(
      requiredString(bookId, "book_id"),
      requiredString(url, "url"),
    );
    if (__v) return __v;
    // format 决定清洗分支与入库格式：拼错会按 markdown 清洗却以 lake 之类入库，必须在入口拦下
    if (format !== "markdown" && format !== "html") {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({
          error: "INVALID_FORMAT",
          message: "format 只能是 markdown 或 html",
          received: format,
        }, null, 2) }],
        isError: true,
      };
    }

    const publicUrl = await validatePublicHttpUrl(url);
    if (!publicUrl.ok) {
      return importFetchError("INVALID_PUBLIC_URL", publicUrl.error, url);
    }

    // 解析 paths
    let paths: string[];
    const pathsResult = idsArgToArray(args?.paths);
    if (Array.isArray(pathsResult)) {
      paths = pathsResult as string[];
    } else {
      return pathsResult;
    }
    if (paths.length === 0) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: "INVALID_PATHS", message: "paths 不能为空" }, null, 2) }],
        isError: true,
      };
    }
    paths = paths.slice(0, 5);

    // ── 1. 抓取网页 ──
    let pageTitle: string;
    let pageBody: string;

    try {
      const fetchRes = await requestPublicUrl(publicUrl);

      if (fetchRes.status >= 300 && fetchRes.status < 400) {
        clearTimeout(fetchRes.deadline);
        fetchRes.stream.destroy();
        return importFetchError("REDIRECT_BLOCKED", `抓取 URL 禁止重定向，HTTP ${fetchRes.status}`, url);
      }

      if (fetchRes.status < 200 || fetchRes.status >= 300) {
        clearTimeout(fetchRes.deadline);
        fetchRes.stream.destroy();
        return {
          content: [{ type: "text" as const, text: JSON.stringify({
            error: "FETCH_URL_FAILED",
            message: `抓取 URL 失败，HTTP ${fetchRes.status}`,
            url,
          }, null, 2) }],
          isError: true,
        };
      }

      const contentLength = Number(fetchRes.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_BYTES) {
        clearTimeout(fetchRes.deadline);
        fetchRes.stream.destroy();
        return importFetchError("FETCH_URL_TOO_LARGE", `响应正文超过 ${MAX_IMPORT_BYTES} 字节上限`, url);
      }

      const html = await readLimitedText(fetchRes.stream, fetchRes.deadline);

      // 提取标题
      const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
      pageTitle = titleMatch
        ? titleMatch[1].trim().replace(/\s+/g, " ")
        : new URL(url).hostname;

      // 提取正文（调 common/html-cleaner）
      pageBody = extractAndCleanContent(html, format as "markdown" | "html");
    } catch (err) {
      if (err instanceof ImportTooLargeError) {
        return importFetchError("FETCH_URL_TOO_LARGE", err.message, url);
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify({
          error: "FETCH_URL_ERROR",
          message: `抓取 URL 时发生网络错误: ${err instanceof Error ? err.message : String(err)}`,
          url,
        }, null, 2) }],
        isError: true,
      };
    }

    const title = (args?.title as string) || pageTitle;

    // ── 2. 追尾源链接 ──
    const finalBody = format === "html"
      ? appendSourceLinkByFormat(pageBody, url, "原文", format)
      : appendSourceLink(pageBody, url, "原文");

    // ── 3. 逐路径创建文档 ──
    const results: Array<{ path: string; doc_id?: number; slug?: string; error?: string }> = [];

    for (const path of paths) {
      results.push(await createDocUnderPath(bookId, path, { title, body: finalBody, format }, `Import URL doc to ${path}`));
    }

    return {
      content: [{ type: "text" as const, text: JSON.stringify({
        source_url: url,
        source_title: pageTitle,
        title,
        book_id: bookId,
        paths,
        results,
        total: results.length,
        success: results.filter((r) => r.doc_id).length,
        failed: results.filter((r) => r.error).length,
      }, null, 2) }],
    };
  },
};
