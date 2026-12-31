<!-- 拆分自 references/api/doc_api.md -->

## 获取文档历史版本

```http
GET /api/v2/doc_versions?doc_id={doc_id}
```

**用途**：获取文档最近 100 个已发布版本，按时间倒序。

> 工具行为：默认返回 `id/doc_id/slug/title/user_id/user_login/user_name/created_at/updated_at`。
> ⚠️ 官方 `V2DocVersion` **没有 `version` / `content_changed` 字段**。

### 参数

| 参数 | 位置 | 类型 | 说明 |
|------|------|------|------|
| `doc_id` | query | int | 文档 ID（必填） |
| `raw` | 工具 | boolean | `false`（默认）按裁剪字段返回，`true` 返回上游全部字段 |

### 返回结构

```json
{
  "data": [
    {
      "id": 0,
      "doc_id": 0,
      "slug": "string",
      "title": "string",
      "user_id": 0,
      "created_at": "2019-08-24T14:15:22Z",
      "updated_at": "2019-08-24T14:15:22Z",
      "user": {}
    }
  ]
}
```

### 返回字段 (V2DocVersion)

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | int | 版本 ID |
| `doc_id` | int | 文档 ID |
| `slug` | string | 该版本时的路径 |
| `title` | string | 该版本时的标题 |
| `user_id` | int | 发版人 ID |
| `created_at` | string | 创建时间 (ISO 8601) |
| `updated_at` | string | 更新时间 (ISO 8601) |
| `user` | object | V2User，发版人 |

## 获取文档历史版本详情

```http
GET /api/v2/doc_versions/{id}
```

**用途**：获取指定版本的完整内容，包括正文和 diff。

> 工具行为：默认返回 `user_login`/`user_name` + 完整 `format/body/body_md/body_html/body_asl/diff` + 各字段 `*_chars` 长度；单字段超过 20000 字符会截断并附 `hint`，完整内容传 `raw=true`。

### 参数

| 参数 | 位置 | 类型 | 说明 |
|------|------|------|------|
| `id` | path | int | 版本 ID（必填） |
| `raw` | 工具 | boolean | `false`（默认）按裁剪字段返回，`true` 返回上游全部字段（含未截断的正文） |

### 返回结构

```json
{
  "data": {
    "id": 0,
    "doc_id": 0,
    "slug": "string",
    "title": "string",
    "user_id": 0,
    "format": "markdown",
    "body": "string",
    "body_html": "string",
    "body_asl": "string",
    "body_md": "string",
    "diff": "string",
    "created_at": "2019-08-24T14:15:22Z",
    "updated_at": "2019-08-24T14:15:22Z",
    "user": {}
  }
}
```

### 返回字段 (V2DocVersionDetail)

同 V2DocVersion，外加以下字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `format` | string | 内容格式：markdown / lake / html / lakesheet |
| `body` | string | Markdown 正文 |
| `body_html` | string | HTML 正文 |
| `body_asl` | string | Lake 格式正文 |
| `body_md` | string | Markdown 格式正文（官方字段） |