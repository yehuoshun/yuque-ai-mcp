<!-- 拆分自 references/api/extended_api.md -->

## yuque_batch_get_docs — 批量获取文档

### 端点

`GET /api/v2/repos/:book_id/docs/:id`（并发 N 个请求；`raw` 是工具侧输出开关，不下发 API）

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `book_id` | string | ✅ | 知识库 ID 或 namespace（所有文档共用） |
| `ids` | array | ✅ | 文档 ID / slug 数组，如 `[123,456]` 或 `["slug-a"]`；最多 20 个，空数组或超过 20 个直接报错；也接受 JSON 字符串 |
| `raw` | boolean | ❌ | 返回原始全量 JSON（默认 false，返回 `formatDoc` 精简字段） |

### 返回

```json
{
  "total": 5,
  "ok": 4,
  "docs": {
    "123": { "id": 123, "slug": "doc-1", "title": "文档1", "type": "Doc", "format": "markdown", "public": 1, "word_count": 1500, "body": "...", "body_html": "...", "book_id": 80346623, "updated_at": "2026-01-01T00:00:00.000Z" }
  },
  "errors": [
    { "id": "missing-doc", "detail": { "…": "上游错误原文" } }
  ]
}
```

- `docs` 仅在至少 1 篇成功时出现：以请求里传入的 id（字符串化）为 key 的对象，**不是数组**；`errors` 仅在有条目失败时出现，`errors[].detail` 是上游原始错误对象。
- 没有 `success` / `failed` 字段，`ok` 即成功篇数；`docs` 各 value 是 `formatDoc` 结果的对象（`doc/batch-get-docs.ts` 已把 `wrapResult` 序列化出的字符串 parse 回对象，**客户端直接取字段即可，不用再 parse**）。

---

## yuque_batch_get_repos — 批量获取知识库

### 端点

`GET /api/v2/repos/:id`（并发 N 个请求）

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `ids` | array | ✅ | 知识库 ID / namespace 数组，如 `[123]` 或 `["group/repo-a"]`；最多 20 个，空数组或超过 20 个直接报错；也接受 JSON 字符串 |

### 返回

```json
{
  "total": 3,
  "ok": 3,
  "repos": {
    "456": { "id": 456, "slug": "ns1", "name": "知识库1", "namespace": "group/ns1", "public": 1, "items_count": 10, "likes_count": 2, "user_id": 1, "created_at": "…", "updated_at": "…" }
  }
}
```

- `repos` 仅在至少 1 个成功时出现：以请求里传入的 id（字符串化）为 key 的对象，**不是数组**；有条目失败时多一个 `errors: [{ id, detail }]`。
- 没有 `success` / `failed` 字段，`ok` 即成功个数；本工具无 `type` / `raw` 参数，固定返回 `formatRepo` 精简字段。
- `repos` 各 value 是 `formatRepo` 结果的对象（`repo/batch-get-repos.ts` 已 parse 回对象，**客户端不用再 parse**）。

---
