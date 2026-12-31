/**
 * doc/export-repo — 批量导出知识库全部文档为 Markdown
 *
 * 流程：
 *   1. 获取 TOC 目录树 → 构建目录结构
 *   2. 分页获取全部文档列表
 *   3. 逐个获取文档详情（body + body_html）
 *   4. 解析 body_html 中的图片/附件 → 尝试下载 → 成功替换为本地路径，失败保留原链接
 *   5. 按 TOC 目录结构创建文件夹，文件以标题命名
 *   6. 生成 INDEX.md（目录树 + 文档列表）+ GRAPH.md（文档间引用关系）
 *   7. 输出导出报告
 */

import { writeFile, mkdir, readFile, rename } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { existsSync } from "node:fs";
import type { McpTool } from "../common/types.js";
import { apiGet, isErrorResult } from "../common/api-client.js";
import { loadConfig } from "../common/config.js";
import {
  resolveExportDir,
  ensureSafeExportDir,
} from "../common/export-common.js";
import { buildTocDocDirMap } from "./export-toc.js";
import { buildIndexMd } from "./export-index.js";
import { buildGraphMd, extractYuqueLinks } from "./export-graph.js";
import { reqIdLike, toIdStr } from "../common/validate.js";
import { exportDocs, writeGeneratedFile } from "./export-repo/impl.js";

// ─── 主工具 ────────────────────────────────────────────

export const repoExport: McpTool = {
  name: "yuque_export_repo",
  description: "Export all docs in a repo as Markdown files organized by TOC dir structure, with images downloaded and INDEX.md+GRAPH.md generated. 详见 references/api/extended_api.md",

  inputSchema: {
    type: "object",
    properties: {
      book_id: {
        type: ["string", "number"],
        description: "Repository ID (numeric) or namespace like group/book_slug (required). number 或字符串都接受",
      },
      output_dir: {
        type: "string",
        description: "Output directory path (absolute or relative). Defaults to ./yuque-export/<book_slug>/",
      },
      download_images: {
        type: "boolean",
        description: "Download images to local (default true). Set false to skip download.",
      },
      raw_body: {
        type: "boolean",
        description: "Use raw body field instead of converting body_html to markdown (default false)",
      },
    },
    required: ["book_id"],
  },

  async handler(args) {
    const cfg = loadConfig();
    const __v = reqIdLike(args?.book_id, "book_id");
    if (__v) return __v;
    const bookId = toIdStr(args?.book_id);
    const downloadImages = args?.download_images !== false;
    const rawBody = args?.raw_body === true;

    // ── 1. 获取知识库信息 ──
    const repoData = await apiGet(`/repos/${bookId}`, undefined, "Export: get repo");
    if (isErrorResult(repoData)) return repoData;

    const repo = (repoData as { data?: { slug?: string; name?: string } }).data || {};
    const bookSlug = repo.slug || bookId.replace(/\//g, "_");

    // 导出目录：默认落在 cwd 下的 ./yuque-export/<slug>。output_dir 可以是绝对路径，但必须落在
    // 允许的根之内（默认 cwd，可用 YUQUE_EXPORT_ROOT 指定），避免参数被注入后写到系统目录/家目录。
    const rawOutDir = (args?.output_dir as string) || `./yuque-export/${bookSlug}`;
    const dirGuard = resolveExportDir(rawOutDir);
    if (dirGuard.error) {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({ error: "INVALID_OUTPUT_DIR", message: dirGuard.error }, null, 2),
        }],
        isError: true,
      };
    }
    const outputDir = dirGuard.dir;
    const imagesDir = join(outputDir, "images");
    const attachmentsDir = join(outputDir, "attachments");

    // ── 2. 获取 TOC 目录树 ──
    const tocData = await apiGet(`/repos/${bookId}/toc`, undefined, "Export: get TOC");
    let tocNodes: Array<{ uuid: string; title: string; parent_uuid: string; child_uuid: string; doc_id?: number; type: string; url: string }> = [];
    if (!isErrorResult(tocData)) {
      tocNodes = ((tocData as { data?: typeof tocNodes }).data || []) as typeof tocNodes;
    }

    const docDirMap = buildTocDocDirMap(tocNodes);

    // ── 3. 分页获取全部文档 ──
    const allDocs: Array<{ id: number; slug: string; title: string }> = [];
    let offset = 0;
    const pageSize = 100;

    while (true) {
      const listData = await apiGet(
        `/repos/${bookId}/docs`,
        { offset: String(offset), limit: String(pageSize) },
        "Export: list docs",
      );
      if (isErrorResult(listData)) return listData;

      const list = listData as { data?: Array<{ id: number; slug: string; title: string }> };
      const docs = list.data || [];
      allDocs.push(...docs);

      if (docs.length < pageSize) break;
      offset += pageSize;
    }

    if (allDocs.length === 0) {
      return {
        content: [{
          type: "text" as const,
          text: JSON.stringify({
            status: "empty",
            message: `知识库 "${bookSlug}" 没有文档`,
          }, null, 2),
        }],
      };
    }

    // ── 4. 创建输出目录 ──
    await mkdir(outputDir, { recursive: true });
    await ensureSafeExportDir(outputDir);
    if (downloadImages) {
      await mkdir(imagesDir, { recursive: true });
      await mkdir(attachmentsDir, { recursive: true });
      await ensureSafeExportDir(imagesDir);
      await ensureSafeExportDir(attachmentsDir);
    }

    // ── 5. 逐个导出文档 ──
    const results = await exportDocs(
      allDocs,
      outputDir,
      imagesDir,
      attachmentsDir,
      downloadImages,
      rawBody,
      cfg.token,
      docDirMap,
    );

    // ── 6. 生成 INDEX.md 和 GRAPH.md ──
    const indexContent = buildIndexMd(tocNodes, results, repo.name || bookSlug, outputDir);
    await writeGeneratedFile(join(outputDir, "INDEX.md"), indexContent);

    const graphContent = buildGraphMd(results, outputDir);
    await writeGeneratedFile(join(outputDir, "GRAPH.md"), graphContent);

    // ── 7. 生成导出报告 ──
    const okCount = results.filter((r) => r.status === "ok").length;
    const errorCount = results.filter((r) => r.status === "error").length;
    const totalImagesDownloaded = results.reduce((sum, r) => sum + r.images_downloaded, 0);
    const totalImagesFailed = results.reduce((sum, r) => sum + r.images_failed, 0);

    const report = {
      status: "done",
      repo: { id: bookId, slug: bookSlug, name: repo.name },
      output_dir: outputDir,
      summary: {
        total_docs: allDocs.length,
        ok: okCount,
        error: errorCount,
        images_downloaded: totalImagesDownloaded,
        images_failed: totalImagesFailed,
      },
      index_file: join(outputDir, "INDEX.md"),
      graph_file: join(outputDir, "GRAPH.md"),
      files: results,
    };

    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify(report, null, 2),
      }],
    };
  },
};
