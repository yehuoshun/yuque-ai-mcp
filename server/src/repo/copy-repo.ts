/**
 * repo/copy-repo — 批量跨知识库文档复制
 *
 * Agent 清洗内容后传入 documents 数组，工具并发建目录+创建文档（并发数 COPY_CONCURRENCY=5）
 */

import type { McpTool } from "../common/types.js";
import { apiPost, isErrorResult } from "../common/api-client.js";
import { requiredString } from "../common/validate.js";
import { ensureDirectoryPath, appendDocToToc } from "../common/toc-ops.js";
import { appendSourceLink } from "../common/copy-common.js";

/** 并发复制数：平衡速度与语雀 API 限流 */
const COPY_CONCURRENCY = 5;

interface CopyDocument {
  title: string;
  body: string;
  format: string;
  paths: string[];
  source_url?: string;
  source_title?: string;
}

function invalidDocuments(message: string) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ error: "INVALID_DOCUMENTS", message }, null, 2) }],
    isError: true,
  };
}

/** 兼容旧客户端的 JSON 字符串，同时严格校验直接传入的文档对象。 */
function parseDocuments(value: unknown): CopyDocument[] | ReturnType<typeof invalidDocuments> {
  let parsed: unknown = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return invalidDocuments("documents 必须是合法 JSON 数组或文档对象数组");
    }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return invalidDocuments("documents 必须是非空文档对象数组");
  }
  for (const [index, item] of parsed.entries()) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return invalidDocuments(`documents[${index}] 必须是对象`);
    }
    const doc = item as Record<string, unknown>;
    if (typeof doc.title !== "string" || typeof doc.body !== "string" ||
        typeof doc.format !== "string" || !["markdown", "html", "lake"].includes(doc.format)) {
      return invalidDocuments(`documents[${index}] 的 title/body 必须是字符串，format 必须是 markdown/html/lake`);
    }
    if (!Array.isArray(doc.paths) || doc.paths.length < 1 || doc.paths.length > 5 ||
        doc.paths.some(path => typeof path !== "string" || path.trim() === "")) {
      return invalidDocuments(`documents[${index}].paths 必须包含 1–5 个非空字符串`);
    }
    if ((doc.source_url !== undefined && typeof doc.source_url !== "string") ||
        (doc.source_title !== undefined && typeof doc.source_title !== "string")) {
      return invalidDocuments(`documents[${index}] 的 source_url/source_title 必须是字符串`);
    }
  }
  return parsed as CopyDocument[];
}

export const repoCopy: McpTool = {
  name: "yuque_copy_repo",
  description: "Batch copy documents to another repo. Agent provides cleaned documents array (title/body/format/paths). Tool creates TOC dirs and copies. 详见 references/api/extended_api.md",

  inputSchema: {
    type: "object",
    properties: {
      target_book_id: {
        type: "string",
        description: "Target repository ID or namespace (required)",
      },
      documents: {
        oneOf: [
          {
            type: "array",
            description: "Documents to copy",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                body: { type: "string" },
                format: { type: "string", enum: ["markdown", "html", "lake"] },
                paths: { type: "array", items: { type: "string" }, maxItems: 5 },
                source_url: { type: "string" },
                source_title: { type: "string" },
              },
              required: ["title", "body", "format", "paths"],
            },
          },
          {
            type: "string",
            description: "Legacy JSON-encoded documents array",
          },
        ],
        description: "Array of {title, body, format, paths, source_url?, source_title?}; paths contains 1-5 directory paths. A JSON string is accepted for legacy clients. (required)",
      },
      raw: {
        type: "boolean",
        description: "Return raw full JSON",
      },
    },
    required: ["target_book_id", "documents"],
  },

  async handler(args) {
    const __v = requiredString(args?.target_book_id, "target_book_id");
    if (__v) return __v;
    const targetBookId = args?.target_book_id as string;

    const docsResult = parseDocuments(args?.documents);
    if (!Array.isArray(docsResult)) return docsResult;
    const documents = docsResult;

    // 预处理：追尾源链接
    const preparedDocs = documents.map((doc) => {
      let body = doc.body || "";
      if (doc.source_url) {
        body = appendSourceLink(body, doc.source_url, doc.source_title || "原文档");
      }
      return {
        title: doc.title || "无标题",
        body,
        format: doc.format || "markdown",
        paths: (doc.paths || []).slice(0, 5),
      };
    });

    let totalSuccess = 0;
    let totalFailed = 0;
    const details: Array<{
      title: string;
      paths: string[];
      results: Array<{ path: string; doc_id?: number; slug?: string; error?: string; warning?: string }>;
    }> = [];

    // 分批并发复制
    for (let i = 0; i < preparedDocs.length; i += COPY_CONCURRENCY) {
      const batch = preparedDocs.slice(i, i + COPY_CONCURRENCY);

      const batchResults = await Promise.all(
        batch.map(async (doc) => {
          const { title, body, format, paths } = doc;

          if (paths.length === 0) {
            return { title, paths: [] as string[], results: [{ path: "", error: "paths 为空" }] };
          }

          // 同一文档的多个 paths 也并发
          const pathResults = await Promise.all(
            paths.map(async (path): Promise<{ path: string; doc_id?: number; slug?: string; error?: string; warning?: string }> => {
              try {
                const dirResult = await ensureDirectoryPath(targetBookId, path);
                if (!dirResult.uuid) {
                  return { path, error: dirResult.error || "目录创建失败" };
                }
                const dirUuid = dirResult.uuid;

                const payload: Record<string, unknown> = { title, body, format };
                const data = await apiPost(`/repos/${targetBookId}/docs`, payload, `Copy doc to ${path}`);
                if (isErrorResult(data)) {
                  const errMsg = (data as { content?: Array<{ text: string }> }).content?.[0]?.text || "Unknown error";
                  return { path, error: errMsg };
                }

                const newDoc = (data as { data?: { id: number; slug: string } }).data;
                if (!newDoc?.id) {
                  return { path, error: "文档创建返回无 ID" };
                }

                const { warning } = await appendDocToToc(targetBookId, newDoc.id, dirUuid);
                return { path, doc_id: newDoc.id, slug: newDoc.slug, ...(warning ? { warning } : {}) };
              } catch (err) {
                return { path, error: err instanceof Error ? err.message : String(err) };
              }
            }),
          );

          return { title, paths, results: pathResults };
        }),
      );

      for (const r of batchResults) {
        for (const pr of r.results) {
          if (pr.error || pr.warning) totalFailed++;
          else totalSuccess++;
        }
        details.push(r);
      }

      // batchResults 是 for 循环内的 const，出作用域自动释放，无需手动清空
    }

    const summary = {
      target_book_id: targetBookId,
      total_docs: documents.length,
      total_copies: totalSuccess,
      total_failed: totalFailed,
      partial: totalSuccess > 0 && totalFailed > 0,
      details,
    };

    return {
      content: [{ type: "text" as const, text: JSON.stringify(summary, null, 2) }],
      ...(totalSuccess === 0 ? { isError: true as const } : {}),
    };
  },
};