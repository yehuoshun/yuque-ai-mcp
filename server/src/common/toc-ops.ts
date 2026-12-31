/**
 * common/toc-ops — TOC 目录与文档操作层（门面）
 *
 * 职责：目录创建/查找、文档追加、路径解析、批量 op 执行、写操作回读校验。
 * 缓存层见 common/toc-cache.ts。
 *
 * 被 doc/copy-doc、doc/import-url、doc/import-file、doc/create-doc、
 * repo/copy-repo、toc/batch-update 共用。
 *
 * 实现按职责拆分（300 行上限）：
 * - toc-ops/ensure.ts     目录查找、创建/复用、路径创建
 * - toc-ops/append.ts     文档追加到 TOC
 * - toc-ops/resolve.ts    目标解析（uuid / title）
 * - toc-ops/verify.ts     写操作回读校验
 * - toc-ops/execute-op.ts 批量 op 执行
 * - toc-ops/op-types.ts   批量 op 类型
 */

export { findTitleNode, ensureTitle, ensureDirectoryPath } from "./toc-ops/ensure.js";
export type { PathResult } from "./toc-ops/ensure.js";
export { appendDocToToc } from "./toc-ops/append.js";
export { resolveTarget } from "./toc-ops/resolve.js";
export { verifyDocPlacement, verifyNodePlacement } from "./toc-ops/verify.js";
export { executeOp } from "./toc-ops/execute-op.js";
export type {
  CreateTitleOp,
  AppendNodeOp,
  RemoveNodeOp,
  MoveNodeOp,
  PrependDocOp,
  TocOp,
  OpResult,
} from "./toc-ops/op-types.js";
