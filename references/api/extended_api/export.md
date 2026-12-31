<!-- 拆分自 references/api/extended_api.md -->

## yuque_export_doc — 导出单篇文档

### 端点

`GET /api/v2/repos/docs/:id`（获取文档内容）

### 职责

取文档 → 转 Markdown → 加 frontmatter → 写磁盘。资源下载已拆分到 `yuque_export_resources`。

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | 文档 ID 或 slug |
| `book_id` | string | ❌ | 知识库 ID 或 namespace；用 slug 定位文档时必填，请求 `/repos/:book_id/docs/:slug` |
| `output_dir` | string | ✅ | 输出目录路径，文件名固定为 `<output_dir>/<标题>.md`；已有文件返回 `EXPORT_FILE_CREATE_FAILED`，不覆盖 |
| `raw_body` | boolean | ❌ | 直接用 body 字段，不做 body_html → Markdown 转换，默认 `false` |

`output_dir` 由 `resolveExportDir()` 校验：入参可传相对或绝对路径，解析后必须等于或位于 `YUQUE_EXPORT_ROOT`（默认 `process.cwd()`）之下，越界返回 `INVALID_OUTPUT_DIR`。返回体里的 `output_dir` / `file` 是**解析后的绝对路径**，与入参写法无关。

### 返回

```json
{
  "status": "done",
  "doc": { "id": "123", "slug": "my-doc", "title": "文档标题", "format": "markdown" },
  "output_dir": "D:/notes/export/my-doc",
  "file": "D:/notes/export/my-doc/文档标题.md",
  "word_count": 1500,
  "note": "图片/附件引用保留原始 URL。如需下载资源，请调用 yuque_export_resources"
}
```

### 与 yuque_export_resources 搭配

```
1. yuque_export_doc → 拿到 .md（图片为 CDN URL）
2. yuque_export_resources → 下载资源到本地
3. Agent 替换 .md 中的 CDN URL 为本地路径
```

---

## yuque_export_resources — 下载文档资源

### 端点

`GET /api/v2/repos/docs/:id`（获取 body_html；slug 使用 `GET /repos/:book_id/docs/:slug`，此时 `book_id` 必填）

### 职责

解析文档 body_html → 提取图片/附件 → 下载到本地 → 返回 URL→路径映射

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `id` | string | ✅ | 文档 ID 或 slug |
| `book_id` | string | ❌ | 知识库 ID 或 namespace；用 slug 定位文档时必填 |
| `output_dir` | string | ✅ | 资源保存目录，资源落到 `<output_dir>/images/` 与 `<output_dir>/attachments/` |

`output_dir` 由 `resolveExportDir()` 校验：入参可传相对或绝对路径，解析后必须等于或位于 `YUQUE_EXPORT_ROOT`（默认 `process.cwd()`）之下，越界返回 `INVALID_OUTPUT_DIR`；返回体里的 `output_dir` / `mapping[].localPath` 是**解析后的绝对路径**。

### 返回

```json
{
  "status": "done",
  "doc": { "id": "123", "title": "文档标题" },
  "output_dir": "D:/notes/export/my-doc",
  "resources_total": 3,
  "downloaded": 2,
  "failed": 1,
  "mapping": [
    { "url": "https://cdn.../img.png", "localPath": "D:/notes/export/my-doc/images/img.png", "type": "image", "success": true }
  ]
}
```

- `mapping[].localPath` 是**绝对落盘路径**（已 join 到 `output_dir` 下），失败项含 `error`。资源文件名包含完整 URL 的 SHA256 短摘要，避免同名资源碰撞；已有文件仅在 SHA256 内容相同时复用，不同则失败，绝不覆盖。
- 资源仅允许配置的语雀域名白名单，不携带 API token，不跟随重定向；下载采用流式处理，单文件上限 50 MiB。
- 文档无 `body_html` 时返回 `{ "status": "skipped", "doc": {…}, "message": "文档无 body_html 内容，无需下载资源", "output_dir": …, "resources": [], "downloaded": 0, "failed": 0 }`，此时没有 `mapping` / `resources_total` 字段。

---

## yuque_export_repo — 批量导出知识库

### 端点

`GET /api/v2/repos/:book_id`（获取知识库信息：slug / name）  
`GET /api/v2/repos/:book_id/toc`（获取 TOC 目录树）  
`GET /api/v2/repos/:book_id/docs`（分页获取文档列表，`offset` + `limit=100`）  
`GET /api/v2/repos/docs/:id`（逐个获取文档内容）

### 流程

1. 获取知识库信息（slug / name）与 TOC 目录树
2. 分页获取全部文档列表（`offset` + `limit=100`，取到不满一页为止）
3. 并发（5）逐个获取文档详情
4. 下载图片/附件，成功的替换为本地相对路径，失败的保留原链接
5. 按 TOC 目录结构落盘 Markdown；同目录同名文档追加 `-<doc_id>` 去重
6. 生成 `INDEX.md`、`GRAPH.md`（已存在且非本工具生成的同名文件会先改名备份）
7. 输出导出报告

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `book_id` | string | ✅ | 知识库 ID 或 namespace |
| `output_dir` | string | ❌ | 输出目录，默认 `./yuque-export/<book_slug>`（相对进程 cwd） |
| `download_images` | boolean | ❌ | 是否下载图片/附件，默认 `true` |
| `raw_body` | boolean | ❌ | 直接用 body 字段，不做 body_html → Markdown 转换，默认 `false` |

`output_dir` 由 `resolveExportDir()` 校验：入参可传相对或绝对路径，解析后必须位于 `YUQUE_EXPORT_ROOT`（默认 `process.cwd()`）之下，越界返回 `INVALID_OUTPUT_DIR`；返回体里的 `output_dir` / `index_file` / `graph_file` / `files[].file` 都是**解析后的绝对路径**。默认值里的 `<book_slug>` 取知识库 `slug`，取不到时用 `book_id` 把 `/` 换成 `_`。

### 返回

```json
{
  "status": "done",
  "repo": { "id": "80346623", "slug": "ns", "name": "知识库名称" },
  "output_dir": "D:/notes/yuque-export/ns",
  "summary": {
    "total_docs": 50,
    "ok": 50,
    "error": 0,
    "images_downloaded": 120,
    "images_failed": 3
  },
  "index_file": "D:/notes/yuque-export/ns/INDEX.md",
  "graph_file": "D:/notes/yuque-export/ns/GRAPH.md",
  "files": [
    {
      "doc_id": 123,
      "slug": "abc",
      "title": "文档标题",
      "status": "ok",
      "file": "D:/notes/yuque-export/ns/收集/技术/文档标题.md",
      "dir": "收集/技术",
      "images_downloaded": 3,
      "images_failed": 0,
      "outboundLinks": ["https://www.yuque.com/group/ns/def"]
    }
  ]
}
```

- 知识库无文档时返回 `{ "status": "empty", "message": "知识库 \"…\" 没有文档" }`，不写任何文件。
- 普通 Markdown 文档采用独占创建，已存在同名文件时报该篇 `error`，绝不覆盖；建议每次导出使用新目录。`INDEX.md`、`GRAPH.md` 仍沿用生成标记/备份规则。
- `files[]` 逐篇给出 `status`（`ok` / `error`）、`file`、`dir`（TOC 目录，根目录下为空串）、`images_downloaded` / `images_failed`、`outboundLinks`；失败项带 `error`，且 `file` / `dir` 为空串。

---
