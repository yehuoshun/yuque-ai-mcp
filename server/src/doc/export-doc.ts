/**
 * doc/export-doc — 导出单篇文档为 Markdown 文件
 *
 * 职责：取文档 → 转 Markdown → 加 frontmatter → 写磁盘
 * 资源下载已拆到 yuque_export_resources，本工具不负责。
 *
 * 端点：GET /api/v2/repos/docs/:id（复用 yuque_get_doc）
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { McpTool } from "../common/types.js";
import { apiGet, isErrorResult } from "../common/api-client.js";
import { requiredString, check, reqIdLike, toIdStr } from "../common/validate.js";
import {
  resolveExportDir,
  ensureSafeExportDir,
  writeNewTextFile,
  formatFrontMatter,
  sanitizeFilename,
  htmlToMarkdown,
} from "../common/export-common.js";

export const docExportSingle: McpTool = {
  name: "yuque_export_doc",
  description: "Export a single document as Markdown file. Fetches doc → converts body_html to Markdown → adds frontmatter → writes to disk. Resource download is separate (yuque_export_resources). 详见 references/api/extended_api.md",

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
        description: "Output directory path (required). The file will be saved as <output_dir>/<title>.md",
      },
      raw_body: {
        type: "boolean",
        description: "Use raw body field instead of converting body_html to markdown (default false). Useful for markdown-format docs.",
      },
    },
    required: ["id", "output_dir"],
  },

  async handler(args) {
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
    const rawBody = args?.raw_body === true;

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
          content: [{ type: "text" as const, text: JSON.stringify({ error: "按 slug 导出需要 book_id 参数（数字 ID 或 namespace） / exporting by slug requires book_id (numeric ID or namespace)" }, null, 2) }],
          isError: true,
        };
      }
      apiPath = `/repos/${bookId}/docs/${id}`;
    }
    const docData = await apiGet(apiPath, params, "Export doc");
    if (isErrorResult(docData)) return docData;

    const doc = (docData as { data?: Record<string, unknown> }).data || {};
    const body = (doc.body as string) || "";
    const bodyHtml = (doc.body_html as string) || "";
    const format = (doc.format as string) || "markdown";
    const title = (doc.title as string) || "无标题";
    const slug = (doc.slug as string) || `doc_${id}`;
    const createdAt = (doc.created_at as string) || "";
    const updatedAt = (doc.updated_at as string) || "";
    const wordCount = (doc.word_count as number) || 0;
    const description = (doc.description as string) || "";

    // ── 创建输出目录并校验真实路径，防 symlink/junction 越过导出根 ──
    await mkdir(dirGuard.dir, { recursive: true });
    const outputDir = await ensureSafeExportDir(dirGuard.dir);

    // ── 生成 Markdown 内容 ──
    let markdown = "";

    if (format === "markdown" && !rawBody) {
      markdown = body;
    } else if (bodyHtml && !rawBody) {
      markdown = htmlToMarkdown(bodyHtml);
    } else {
      markdown = body || JSON.stringify(doc, null, 2);
    }

    // 添加 frontmatter
    const frontmatter = formatFrontMatter({
      title, slug,
      created_at: createdAt, updated_at: updatedAt,
      word_count: wordCount, description,
    });

    const fileName = sanitizeFilename(title) + ".md";
    const filePath = join(outputDir, fileName);
    try {
      await writeNewTextFile(filePath, frontmatter + markdown);
    } catch (err) {
      return {
        content: [{ type: "text" as const, text: JSON.stringify({
          error: "EXPORT_FILE_CREATE_FAILED",
          message: err instanceof Error ? err.message : String(err),
          file: filePath,
        }, null, 2) }],
        isError: true,
      };
    }

    const report = {
      status: "done",
      doc: { id, slug, title, format },
      output_dir: outputDir,
      file: filePath,
      word_count: wordCount,
      note: "图片/附件引用保留原始 URL。如需下载资源，请调用 yuque_export_resources",
    };

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(report, null, 2),
      }],
    };
  },
};
