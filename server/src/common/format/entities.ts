/**
 * common/format/entities — 基础实体格式化（用户/团队/知识库/小记/TOC/回收站/搜索/Hello）
 */

import type {
  ApiResponse,
  YuqueUserRaw,
  YuqueGroupRaw,
  YuqueRepoRaw,
  YuqueGroupUserRaw,
  YuqueNoteRaw,
  YuqueTocNodeRaw,
  YuqueRecycleRaw,
  YuqueSearchResultRaw,
} from "./types.js";

// ── Hello ─────────────────────────────────────────────────────

export function formatHello(data: ApiResponse<{ message: string }> | { message: string }) {
  const d = (data as ApiResponse<{ message: string }>).data ?? (data as { message: string });
  return { message: d.message };
}

// ── Search ────────────────────────────────────────────────────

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
