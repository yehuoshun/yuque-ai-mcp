/**
 * 语雀导出工具公共函数门面：保留原公开名，全部再导出自 export-common/ 子模块。
 *
 * 原 394 行单文件按职责拆分：
 *   dir-safety.ts —— 导出目录围栏（resolveExportDir / ensureSafeExportDir / writeNewTextFile）
 *   resources.ts  —— 资源提取与受限下载（extractResources / mapLimit / downloadFile 等）
 *   markdown.ts   —— Markdown 生成辅助（formatFrontMatter / sanitizeFilename / htmlToMarkdown 等）
 *
 * 被 export-repo.ts（批量导出）和 export-doc.ts（单篇导出）共享。
 */

// 导出目录围栏
export {
  resolveExportDir,
  ensureSafeExportDir,
  writeNewTextFile,
} from "./export-common/dir-safety.js";

// 资源提取与受限下载
export {
  extractResources,
  RESOURCE_DOWNLOAD_CONCURRENCY,
  mapLimit,
  isTrustedResourceUrl,
  RESOURCE_MAX_BYTES,
  downloadFile,
} from "./export-common/resources.js";
export type { ResourceRef, DownloadResult } from "./export-common/resources.js";

// Markdown 生成辅助
export {
  formatFrontMatter,
  sanitizeFilename,
  mdLinkTarget,
  mdLinkText,
  htmlToMarkdown,
} from "./export-common/markdown.js";
export { unescapeHtml } from "./text-utils.js";
