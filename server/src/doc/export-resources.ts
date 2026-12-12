/**
 * doc/export-resources — 下载文档中的图片/附件到本地
 *
 * 职责：解析文档 body_html → 提取图片/附件 → 下载到指定目录 → 返回路径映射
 *
 * 独立于 yuque_export_doc，用户可按需调用。
 * Agent 编排示例：
 *   1. yuque_export_doc → 拿到 md 文件，图片是原始 URL
 *   2. yuque_export_resources → 下载所有资源到本地
 *   3. 替换 md 中的 URL 为本地路径
 *
 * 端点：GET /api/v2/repos/docs/:id（获取 body_html）
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import type { McpTool } from "../common/types.js";
import { apiGet, isErrorResult } from "../common/api-client.js";
import { requiredString, check, reqIdLike, toIdStr } from "../common/validate.js";
import { resolveExportDir } from "../common/export-common.js";
import { loadConfig } from "../common/config.js";
import { extractResources, downloadFile, mapLimit, RESOURCE_DOWNLOAD_CONCURRENCY } from "../common/export-common.js";

export const docExportResources: McpTool = {
  name: "yuque_export_resources",
  description: "Download images/attachments from a document to local directory. Extracts resource URLs from body_html, downloads to <output_dir>/images/ and <output_dir>/attachments/, returns URL→local_path mapping. 详见 references/api/extended_api.md",

  inputSchema: {
    type: "object",
    properties: {
      id: {
        type: ["string", "number"],
        description: "Document ID or slug (required). number 或字符串都接受",
      },
      book_id: {
        type: "string",
        description: "Repository ID or namespace (recommended when using slug)",
      },
      output_dir: {
        type: "string",
        description: "Output directory path (required). Resources saved to <output_dir>/images/ and <output_dir>/attachments/",
      },
    },
    required: ["id", "output_dir"],
  },

  async handler(args) {
    const cfg = loadConfig();

    // @validate
    const __v = check(
      reqIdLike(args?.id, "id"),
      requiredString(args?.output_dir, "output_dir"),
    );
    if (__v) return __v;

    const id = toIdStr(args?.id);
    const bookId = args?.book_id as string | undefined;
    // 围栏：导出目录必须落在 YUQUE_EXPORT_ROOT（默认 cwd）之内，防止参数被注入后写到系统目录
    const dirGuard = resolveExportDir(args?.output_dir as string);
    if (dirGuard.error) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: "INVALID_OUTPUT_DIR", message: dirGuard.error }, null, 2) }],
        isError: true,
      };
    }
    const outputDir = dirGuard.dir;

    // ── 获取文档详情 ──
    const params: Record<string, string> = { page_size: "200", page: "1" };
    // 数字 ID → /repos/docs/:id；slug → 需 book_id 上下文 /repos/:book_id/docs/:slug（与 yuque_get_doc 一致）
    const isNumericId = /^\d+$/.test(id);
    let apiPath: string;
    if (isNumericId) {
      apiPath = `/repos/docs/${id}`;
    } else {
      if (!bookId) {
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ error: "按 slug 下载资源需要 book_id 参数（数字 ID 或 namespace） / downloading resources by slug requires book_id (numeric ID or namespace)" }, null, 2) }],
          isError: true,
        };
      }
      apiPath = `/repos/${bookId}/docs/${id}`;
    }
    const docData = await apiGet(apiPath, params, "Get doc for resources");
    if (isErrorResult(docData)) return docData;

    const doc = (docData as { data?: Record<string, unknown> }).data || {};
    const bodyHtml = (doc.body_html as string) || "";
    const title = (doc.title as string) || "无标题";

    if (!bodyHtml) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({
          status: "skipped",
          doc: { id, title },
          message: "文档无 body_html 内容，无需下载资源",
          output_dir: outputDir,
          resources: [],
          downloaded: 0,
          failed: 0,
        }, null, 2) }],
      };
    }

    // ── 创建输出目录 ──
    const imagesDir = join(outputDir, "images");
    const attachmentsDir = join(outputDir, "attachments");
    await mkdir(imagesDir, { recursive: true });
    await mkdir(attachmentsDir, { recursive: true });

    // ── 提取资源并下载 ──
    const resources = extractResources(bodyHtml);
    let downloaded = 0;
    let failed = 0;

    const results = await mapLimit(resources, RESOURCE_DOWNLOAD_CONCURRENCY, async (res) => {
      const destDir = res.type === "image" ? imagesDir : attachmentsDir;
      const destPath = join(destDir, res.localPath.split(/[\\/]/).pop() || "file");

      // 已存在则跳过下载，直接算成功（幂等重跑）；与旧实现一致，不把它计入 downloaded
      if (existsSync(destPath)) {
        return { entry: { url: res.url, localPath: destPath, type: res.type, success: true }, wasDownloaded: false };
      }

      const result = await downloadFile(res.url, destPath, cfg.token);
      return {
        entry: { url: res.url, localPath: result.localPath, type: res.type, success: result.success, error: result.error },
        wasDownloaded: result.success,
      };
    });

    const mapping = results.map((r) => r.entry);
    for (const r of results) {
      if (r.wasDownloaded) {
        downloaded++;
      } else if (!r.entry.success) {
        failed++;
      }
    }

    const report = {
      status: "done",
      doc: { id, title },
      output_dir: outputDir,
      resources_total: resources.length,
      downloaded,
      failed,
      mapping,
    };

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(report, null, 2),
      }],
    };
  },
};
