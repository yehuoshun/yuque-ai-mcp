/**
 * 语雀 API 客户端门面：保留原公开名，全部再导出自 api-client/ 子模块。
 *
 * 原 456 行单文件按职责拆分（公开名与原版一致）：
 *   ssrf.ts    —— 公网 URL 校验（validatePublicHttpUrl / PublicHttpUrl / PublicHttpUrlValidation）
 *   retry.ts   —— 重试与退避（fetchWithRetry / USER_AGENT / sleep；重试常量保持模块私有）
 *   response.ts —— 响应与错误归一（isErrorResult；parseJsonResponse / networkError / redirectError 供 request 内部使用）
 *   request.ts —— 端点方法（apiGet / apiPost / apiPut / apiDelete / apiUpload / apiDownload / apiPostWithFallback / apiGetWithFallback）
 *
 * 65 处调用点经此门面引用，公开名零改动。
 */

// SSRF 校验
export {
  validatePublicHttpUrl,
} from "./api-client/ssrf.js";
export type {
  PublicHttpUrl,
  PublicHttpUrlValidation,
} from "./api-client/ssrf.js";

// 重试与退避
export {
  fetchWithRetry,
  sleep,
  USER_AGENT,
} from "./api-client/retry.js";

// 响应与错误归一
export {
  isErrorResult,
} from "./api-client/response.js";

// 端点方法
export {
  apiGet,
  apiPost,
  apiPut,
  apiDelete,
  apiUpload,
  apiDownload,
  apiPostWithFallback,
  apiGetWithFallback,
} from "./api-client/request.js";
