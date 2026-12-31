/**
 * 公共格式化函数（门面） — 对 API 原始响应做字段裁剪，减少 AI token 消耗
 *
 * 默认精简输出，传 raw=true 可获取全量原始 JSON。
 * 实现按职责拆分（300 行上限）：
 * - format/types.ts     语雀原始数据类型
 * - format/entities.ts  用户/团队/知识库/小记/TOC/回收站/搜索/Hello
 * - format/doc.ts       文档与版本格式化
 * - format/wrap.ts      通用包装器（wrapResult/handleApiCall）
 */

export {
  formatHello,
  formatSearchResult,
  formatUser,
  formatUserGroup,
  formatRepo,
  formatGroupUser,
  formatNote,
  formatNoteSummary,
  formatToc,
  formatRecycle,
} from "./format/entities.js";
export {
  formatDoc,
  formatDocSummary,
  formatDocVersion,
  formatDocVersionDetail,
} from "./format/doc.js";
export { wrapResult, handleApiCall } from "./format/wrap.js";
export type {
  ApiResponse,
  YuqueUserRaw,
  YuqueGroupRaw,
  YuqueDocRaw,
  YuqueDocVersionRaw,
  YuqueDocVersionDetailRaw,
  YuqueRepoRaw,
  YuqueGroupUserRaw,
  YuqueNoteRaw,
  YuqueTocNodeRaw,
  YuqueRecycleRaw,
  YuqueSearchResultRaw,
} from "./format/types.js";
