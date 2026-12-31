/**
 * common/format/doc — 文档与版本格式化
 */

import type {
  ApiResponse,
  YuqueDocRaw,
  YuqueDocVersionRaw,
  YuqueDocVersionDetailRaw,
} from "./types.js";

/** 数据表/表格正文单字段截断上限：防止超长内容撑爆 stdio（完整内容走 raw:true 或调小 page_size） */
const SHEET_BODY_FIELD_LIMIT = 20_000;

/**
 * 文档详情裁剪输出。
 * 对齐官方 V2DocDetail 关键字段：补 `type`（含 Table 数据表/HtmlDoc）；
 * 数据表/表格正文（body_table/body_sheet）默认透出，超过 SHEET_BODY_FIELD_LIMIT 截断并附 hint。
 */
export function formatDoc(data: ApiResponse<YuqueDocRaw> | YuqueDocRaw) {
  const d = (data as ApiResponse<YuqueDocRaw>).data ?? (data as YuqueDocRaw);
  const out: Record<string, unknown> = {
    id: d.id,
    slug: d.slug,
    title: d.title,
    type: d.type,
    format: d.format,
    public: d.public,
    word_count: d.word_count,
    body: d.body,
    body_html: d.body_html,
    description: d.description,
    book_id: d.book_id,
    user_id: d.user_id,
    created_at: d.created_at,
    updated_at: d.updated_at,
  };
  for (const [key, val] of [
    ["body_table", d.body_table],
    ["body_sheet", d.body_sheet],
  ] as const) {
    if (!val) continue;
    if (val.length > SHEET_BODY_FIELD_LIMIT) {
      out[key] = val.slice(0, SHEET_BODY_FIELD_LIMIT);
      out[`${key}_truncated`] = true;
      out[`${key}_full_length`] = val.length;
    } else {
      out[key] = val;
    }
  }
  return out;
}

export function formatDocSummary(data: ApiResponse<YuqueDocRaw> | YuqueDocRaw) {
  const d = (data as ApiResponse<YuqueDocRaw>).data ?? (data as YuqueDocRaw);
  return {
    id: d.id,
    slug: d.slug,
    title: d.title,
    type: d.type,
    format: d.format,
    public: d.public,
    word_count: d.word_count,
    updated_at: d.updated_at,
    // deleted=true 视图下返回
    deleted_at: d.deleted_at,
    deleted_slug: d.deleted_slug,
  };
}

/** 版本详情单字段截断上限：防止超长正文撑爆 stdio（完整内容走 raw:true） */
const VERSION_FIELD_LIMIT = 20_000;

/** 版本列表条目（V2DocVersion）：官方字段集，无 version / content_changed */
export function formatDocVersion(data: YuqueDocVersionRaw | ApiResponse<YuqueDocVersionRaw>) {
  const d = (data as ApiResponse<YuqueDocVersionRaw>).data ?? (data as YuqueDocVersionRaw);
  return {
    id: d.id,
    doc_id: d.doc_id,
    slug: d.slug,
    title: d.title,
    user_id: d.user_id,
    user_login: d.user?.login,
    user_name: d.user?.name,
    created_at: d.created_at,
    updated_at: d.updated_at,
  };
}

/** 版本详情（V2DocVersionDetail）：保留正文/格式/diff，超长字段按 VERSION_FIELD_LIMIT 截断 */
export function formatDocVersionDetail(
  data: YuqueDocVersionDetailRaw | ApiResponse<YuqueDocVersionDetailRaw>,
) {
  const d = (data as ApiResponse<YuqueDocVersionDetailRaw>).data ?? (data as YuqueDocVersionDetailRaw);
  const out: Record<string, unknown> = {
    id: d.id,
    doc_id: d.doc_id,
    slug: d.slug,
    title: d.title,
    user_id: d.user_id,
    user_login: d.user?.login,
    user_name: d.user?.name,
    format: d.format,
    created_at: d.created_at,
    updated_at: d.updated_at,
  };

  let truncated = false;
  for (const key of ["body", "body_md", "body_html", "body_asl", "diff"] as const) {
    const val = d[key];
    if (typeof val !== "string" || val === "") continue;
    out[`${key}_chars`] = val.length;
    if (val.length > VERSION_FIELD_LIMIT) {
      out[key] = val.slice(0, VERSION_FIELD_LIMIT);
      truncated = true;
    } else {
      out[key] = val;
    }
  }
  if (truncated) {
    out.hint = `超长字段已按 ${VERSION_FIELD_LIMIT} 字符截断，完整内容请传 raw=true`;
  }
  return out;
}
