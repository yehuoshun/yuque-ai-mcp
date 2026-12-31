/**
 * common/format/types — 格式化层的语雀原始数据类型
 */

/** 语雀用户原始数据 */
export interface YuqueUserRaw {
  id: number;
  login: string;
  name: string;
  description?: string;
  avatar_url?: string;
  books_count?: number;
  followers_count?: number;
}

/** 语雀团队原始数据 */
export interface YuqueGroupRaw {
  id: number;
  login: string;
  name: string;
  description?: string;
  avatar_url?: string;
}

/** 语雀文档原始数据 */
export interface YuqueDocRaw {
  id: number;
  slug: string;
  title: string;
  /** 文档类型 (Doc:普通文档, Sheet:表格, Thread:话题, Board:图集, Table:数据表, HtmlDoc:HTML 文档) */
  type?: string;
  format?: string;
  public?: number;
  word_count?: number;
  body?: string;
  body_html?: string;
  /** 数据表正文内容, 文档为 Table 类型时返回（官方 V2DocDetail.body_table） */
  body_table?: string;
  /** 表格正文内容, 文档为 Sheet 类型时返回（官方 V2DocDetail.body_sheet） */
  body_sheet?: string;
  description?: string;
  book_id?: number;
  user_id?: number;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string;
  deleted_slug?: string;
}

/** 语雀文档版本原始数据（官方 V2DocVersion，无 version/content_changed 字段） */
export interface YuqueDocVersionRaw {
  id: number;
  doc_id: number;
  slug?: string;
  title: string;
  user_id?: number;
  created_at?: string;
  updated_at?: string;
  user?: { login?: string; name?: string };
}

/** 语雀文档版本详情原始数据（官方 V2DocVersionDetail） */
export interface YuqueDocVersionDetailRaw extends YuqueDocVersionRaw {
  format?: string;
  body?: string;
  body_html?: string;
  body_asl?: string;
  body_md?: string;
  diff?: string;
}

/** 语雀知识库原始数据 */
export interface YuqueRepoRaw {
  id: number;
  slug: string;
  name: string;
  namespace?: string;
  description?: string;
  public?: number;
  items_count?: number;
  likes_count?: number;
  user_id?: number;
  created_at?: string;
  updated_at?: string;
}

/** 语雀团队成员原始数据 */
export interface YuqueGroupUserRaw {
  id: number;
  login: string;
  name: string;
  role?: number;
  avatar_url?: string;
  created_at?: string;
  user?: YuqueUserRaw;
}

/** 语雀小记原始数据 */
export interface YuqueNoteRaw {
  id: number;
  slug: string;
  title?: string;
  content?: string | { abstract?: string };
  word_count?: number;
  public?: number;
  book_id?: number;
  created_at?: string;
  updated_at?: string;
  note_url?: string;
}

/** 语雀 TOC 节点原始数据 */
export interface YuqueTocNodeRaw {
  title: string;
  uuid: string;
  type?: string;
  doc_id?: number;
  level?: number;
  visible?: boolean;
  url?: string;
  child_uuid?: string;
  parent_uuid?: string;
}

/** 语雀回收站项目原始数据 */
export interface YuqueRecycleRaw {
  id: number;
  title: string;
  type?: string;
  slug?: string;
  deleted_at?: string;
  user_id?: number;
  book_id?: number;
}

/** 带 data 包装的 API 响应 */
export interface ApiResponse<T> {
  data?: T;
  meta?: unknown;
}

export interface YuqueSearchResultRaw {
  id: number;
  type?: string;
  title: string;
  summary?: string;
  url?: string;
  info?: string;
  target?: {
    id: number;
    slug?: string;
    title?: string;
    book_id?: number;
    word_count?: number;
    updated_at?: string;
    content_updated_at?: string;
    book?: { id?: number; name?: string; slug?: string; namespace?: string };
  };
}
