/**
 * 公共格式化函数 — 对 API 原始响应做字段裁剪，减少 AI token 消耗
 *
 * 默认精简输出，传 raw=true 可获取全量原始 JSON
 */

// ── 类型定义 ──────────────────────────────────────────────────

/** 语雀用户原始数据 */
interface YuqueUserRaw {
  id: number;
  login: string;
  name: string;
  description?: string;
  avatar_url?: string;
  books_count?: number;
  followers_count?: number;
}

/** 语雀团队原始数据 */
interface YuqueGroupRaw {
  id: number;
  login: string;
  name: string;
  description?: string;
  avatar_url?: string;
}

/** 语雀文档原始数据 */
interface YuqueDocRaw {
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
interface YuqueDocVersionRaw {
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
interface YuqueDocVersionDetailRaw extends YuqueDocVersionRaw {
  format?: string;
  body?: string;
  body_html?: string;
  body_asl?: string;
  body_md?: string;
  diff?: string;
}

/** 语雀知识库原始数据 */
interface YuqueRepoRaw {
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
interface YuqueGroupUserRaw {
  id: number;
  login: string;
  name: string;
  role?: number;
  avatar_url?: string;
  created_at?: string;
  user?: YuqueUserRaw;
}

/** 语雀小记原始数据 */
interface YuqueNoteRaw {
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
interface YuqueTocNodeRaw {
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
interface YuqueRecycleRaw {
  id: number;
  title: string;
  type?: string;
  slug?: string;
  deleted_at?: string;
  user_id?: number;
  book_id?: number;
}

/** 带 data 包装的 API 响应 */
interface ApiResponse<T> {
  data?: T;
  meta?: unknown;
}

// ── Hello ─────────────────────────────────────────────────────

export function formatHello(data: ApiResponse<{ message: string }> | { message: string }) {
  const d = (data as ApiResponse<{ message: string }>).data ?? (data as { message: string });
  return { message: d.message };
}

// ── Search ────────────────────────────────────────────────────

interface YuqueSearchResultRaw {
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

export function formatSearchResult(data: YuqueSearchResultRaw) {
  return {
    id: data.id,
    title: data.title?.replace(/<em>|<\/em>/g, "") ?? "",
    summary: data.summary?.replace(/<em>|<\/em>/g, "") ?? "",
    url: data.url ?? "",
    info: data.info ?? "",
    doc_id: data.target?.id ?? data.id,
    slug: data.target?.slug ?? "",
    book_id: data.target?.book_id,
    book_name: data.target?.book?.name ?? "",
    book_slug: data.target?.book?.slug ?? "",
    namespace: data.target?.book?.namespace ?? "",
    word_count: data.target?.word_count,
    updated_at: data.target?.content_updated_at ?? data.target?.updated_at ?? "",
  };
}

// ── User ──────────────────────────────────────────────────────

export function formatUser(data: ApiResponse<YuqueUserRaw> | YuqueUserRaw) {
  const d = (data as ApiResponse<YuqueUserRaw>).data ?? (data as YuqueUserRaw);
  return {
    id: d.id,
    login: d.login,
    name: d.name,
    description: d.description,
    avatar_url: d.avatar_url,
    books_count: d.books_count,
    followers_count: d.followers_count,
  };
}

export function formatUserGroup(data: YuqueGroupRaw) {
  return {
    id: data.id,
    login: data.login,
    name: data.name,
    description: data.description,
    avatar_url: data.avatar_url,
  };
}

// ── Doc ───────────────────────────────────────────────────────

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

// ── Repo ──────────────────────────────────────────────────────

export function formatRepo(data: ApiResponse<YuqueRepoRaw> | YuqueRepoRaw) {
  const d = (data as ApiResponse<YuqueRepoRaw>).data ?? (data as YuqueRepoRaw);
  return {
    id: d.id,
    slug: d.slug,
    name: d.name,
    namespace: d.namespace,
    description: d.description,
    public: d.public,
    items_count: d.items_count,
    likes_count: d.likes_count,
    user_id: d.user_id,
    created_at: d.created_at,
    updated_at: d.updated_at,
  };
}

// ── Group ─────────────────────────────────────────────────────

export function formatGroupUser(data: YuqueGroupUserRaw) {
  const u = data.user ?? data;
  return {
    id: u.id,
    login: u.login,
    name: u.name,
    role: data.role,
    avatar_url: u.avatar_url,
    created_at: data.created_at,
  };
}

// ── Note ──────────────────────────────────────────────────────

export function formatNote(data: ApiResponse<YuqueNoteRaw> | YuqueNoteRaw) {
  const d = (data as ApiResponse<YuqueNoteRaw>).data ?? (data as YuqueNoteRaw);
  return {
    id: d.id,
    slug: d.slug,
    title: d.title,
    content: d.content,
    word_count: d.word_count,
    public: d.public,
    book_id: d.book_id,
    created_at: d.created_at,
    updated_at: d.updated_at,
    note_url: d.note_url,
  };
}

export function formatNoteSummary(data: ApiResponse<YuqueNoteRaw> | YuqueNoteRaw) {
  const d = (data as ApiResponse<YuqueNoteRaw>).data ?? (data as YuqueNoteRaw);
  const abstract = typeof d.content === "object" && d.content?.abstract
    ? d.content.abstract.replace(/<[^>]*>/g, "").substring(0, 200)
    : "";
  return {
    id: d.id,
    slug: d.slug,
    word_count: d.word_count,
    updated_at: d.updated_at,
    abstract,
  };
}

// ── TOC ───────────────────────────────────────────────────────

export function formatToc(data: YuqueTocNodeRaw[]) {
  return data.map((item) => ({
    title: item.title,
    uuid: item.uuid,
    type: item.type,
    doc_id: item.doc_id,
    level: item.level,
    visible: item.visible,
    url: item.url,
    child_uuid: item.child_uuid,
    parent_uuid: item.parent_uuid,
  }));
}

// ── Recycle ───────────────────────────────────────────────────

export function formatRecycle(data: YuqueRecycleRaw) {
  return {
    id: data.id,
    title: data.title,
    type: data.type,
    slug: data.slug,
    deleted_at: data.deleted_at,
    user_id: data.user_id,
    book_id: data.book_id,
  };
}

// ── 通用包装器 ────────────────────────────────────────────────

/**
 * 对工具返回做格式化包装：
 * - 默认调 formatFn 裁剪
 * - 如果用户传了 raw=true，透传原始 JSON
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function wrapResult(
  data: unknown,
  formatFn?: (item: any) => unknown,
  raw?: boolean,
): string {
  if (raw) {
    return JSON.stringify(data, null, 2);
  }
  if (!formatFn) {
    return JSON.stringify(data, null, 2);
  }
  // 处理 { data: [...] } 列表结构
  const obj = data as Record<string, unknown>;
  if (obj?.data && Array.isArray(obj.data)) {
    const formatted = {
      ...(obj.meta ? { meta: obj.meta } : {}),
      data: obj.data.map(formatFn),
    };
    return JSON.stringify(formatted, null, 2);
  }
  // 处理 { data: {...} } 单个对象
  if (obj?.data && typeof obj.data === "object" && !Array.isArray(obj.data)) {
    return JSON.stringify(formatFn(obj.data), null, 2);
  }
  // 处理纯数组（formatToc 等直接处理数组的 format 函数）
  if (Array.isArray(data)) {
    return JSON.stringify(formatFn(data), null, 2);
  }
  // 处理纯对象
  return JSON.stringify(formatFn(data), null, 2);
}

/**
 * 统一处理 API 调用结果：检查错误 → 格式化 → 包装 content 返回
 * 消除 32 处 handler 末尾重复的 isErrorResult + wrapResult 模式。
 */
export function handleApiCall(
  data: unknown,
  formatFn?: ((item: any) => unknown) | undefined,
  raw?: boolean,
): { content: Array<{ type: "text"; text: string }> } | { content: Array<{ type: "text"; text: string }>; isError: true } {
  if (data && typeof data === "object" && "isError" in data && (data as any).isError) {
    return data as { content: Array<{ type: "text"; text: string }>; isError: true };
  }
  return {
    content: [{ type: "text" as const, text: wrapResult(data, formatFn, raw) }],
  };
}