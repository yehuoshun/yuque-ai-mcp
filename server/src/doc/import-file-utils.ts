/**
 * doc/import-file-utils — 文件导入工具函数（门面）
 *
 * 从 import-file.ts 拆分出来的通用工具函数。
 * 实现按职责拆分（300 行上限）：
 * - import-file-utils/types.ts                共用类型（ImportMode/AssetRef/AssetResult）
 * - import-file-utils/upload.ts               上传文件到语雀 CDN
 * - import-file-utils/parse-attachment.ts     附件内容解析（docx/xlsx/pptx/pdf）
 * - import-file-utils/local-refs.ts           从 Markdown 中提取本地引用
 * - import-file-utils/create-doc-under-path.ts 目录下建文档
 * - import-file-utils/process-assets.ts       按模式处理引用
 */

export type { ImportMode, AssetRef, AssetResult } from "./import-file-utils/types.js";
export {
  uploadImage,
  uploadAttachmentFile,
  fetchUserIdForUpload,
} from "./import-file-utils/upload.js";
export { isEmbeddable, parseAttachmentContent } from "./import-file-utils/parse-attachment.js";
export { extractLocalRefs } from "./import-file-utils/local-refs.js";
export { createDocUnderPath } from "./import-file-utils/create-doc-under-path.js";
export { processAssets } from "./import-file-utils/process-assets.js";
