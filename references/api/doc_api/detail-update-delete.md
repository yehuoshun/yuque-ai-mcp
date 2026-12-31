<!-- 拆分自 references/api/doc_api.md -->

## 获取文档详情

```http
GET /api/v2/repos/docs/{id}
```

也可通过 `GET /api/v2/repos/{book_id}/docs/{id}` 或 `GET /api/v2/repos/{group_login}/{book_slug}/docs/{id}` 访问，此时 `id` 支持 slug。

**用途**：获取文档完整内容，包括正文、格式、元信息等。

### 参数

| 参数 | 位置 | 类型 | 说明 | 默认 |
|------|------|------|------|------|
| `id` | path | string | 文档 ID 或 slug（必填；传 slug 时需 book_id） | - |
| `book_id` | - | string | 知识库 ID 或 namespace（可选；id 为 slug 时必填） | - |
| `page_size` | query | int | 数据表分页大小 | 100（1-200） |
| `page` | query | int | 数据表页码 | 1（≥1） |
| `raw` | 工具 | boolean | `false`（默认）按裁剪字段返回，`true` 返回上游全部字段（含 `body_lake`/`body_draft`，以及未截断的 `body_table`/`body_sheet`） | `false` |

> 工具行为：id 为纯数字 → `GET /repos/docs/{id}`；id 为 slug → `GET /repos/{book_id}/docs/{slug}`（book_id 缺失时返回友好报错）。
>
> 默认输出包含 `type`（Doc/Sheet/Thread/Board/Table/HtmlDoc），并透出 `body_table`/`body_sheet` 正文：单字段超过 20000 字符截断并附 `<字段>_truncated=true` / `<字段>_full_length` 提示（如 `body_table_truncated`）；完整内容用 `raw=true` 或调小 `page_size`。`body_lake`/`body_draft` 仍需 `raw=true`。

### 返回结构

```json
{
  "data": {
    "id": 0,
    "type": "Doc",
    "slug": "string",
    "title": "string",
    "description": "string",
    "cover": "string",
    "user_id": 0,
    "book_id": 0,
    "last_editor_id": 0,
    "format": "markdown",
    "body_draft": "string",
    "body": "string",
    "body_sheet": "string",
    "body_table": "string",
    "body_html": "string",
    "body_lake": "string",
    "public": 0,
    "status": "string",
    "likes_count": 0,
    "read_count": 0,
    "hits": 0,
    "comments_count": 0,
    "word_count": 0,
    "created_at": "2019-08-24T14:15:22Z",
    "updated_at": "2019-08-24T14:15:22Z",
    "content_updated_at": "2019-08-24T14:15:22Z",
    "published_at": "2019-08-24T14:15:22Z",
    "first_published_at": "2019-08-24T14:15:22Z",
    "book": {},
    "user": {},
    "creator": {},
    "tags": {},
    "latest_version_id": 0
  }
}
```

### 返回字段

同创建文档返回的 V2DocDetail，另增以下字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `body_draft` | string | 草稿内容 |
| `body_sheet` | string | 表格正文（type=Sheet 时） |
| `body_table` | string | 数据表正文（type=Table 时） |

## 更新文档

```http
PUT /api/v2/repos/{book_id}/docs/{id}
Content-Type: application/json

{"title": "新标题", "body": "新内容"}
```

等价于 `PUT /api/v2/repos/{group_login}/{book_slug}/docs/{id}`。

**用途**：更新指定文档的标题、正文、路径等。所有 body 参数可选，只传需要更新的字段。

### 参数

| 参数 | 位置 | 类型 | 说明 |
|------|------|------|------|
| `book_id` | path | string | 知识库 ID 或 namespace（必填） |
| `id` | path | string | 文档 ID 或 slug（必填） |
| `title` | body | string | 标题 |
| `slug` | body | string | 文档路径 |
| `format` | body | string | 内容格式：markdown / html / lake |
| `body` | body | string | 正文内容 |
| `public` | body | int | 0=私密 / 1=公开 / 2=企业内公开 |
| `raw` | 工具 | boolean | `false`（默认）按裁剪字段返回，`true` 返回上游全部字段 |

### 返回结构

同创建文档返回的 V2DocDetail。

## 删除文档

```http
DELETE /api/v2/repos/{book_id}/docs/{id}
```

等价于 `DELETE /api/v2/repos/{group_login}/{book_slug}/docs/{id}`。

**用途**：删除指定文档，移入回收站。

### 参数

| 参数 | 位置 | 类型 | 说明 |
|------|------|------|------|
| `book_id` | path | string | 知识库 ID 或 namespace（必填） |
| `id` | path | string | 文档 ID 或 slug（必填） |
| `confirm` | 工具 | string | 二次确认，**必填**，且必须为字符串 `DELETE`；否则工具直接返回 isError 提示二次确认，不发起删除请求 |
| `raw` | 工具 | boolean | `false`（默认）按裁剪字段返回，`true` 返回上游全部字段 |

### 返回结构

返回被删除文档的 V2DocDetail。
