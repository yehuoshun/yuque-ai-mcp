<!-- 拆分自 references/api/extended_api.md -->

## yuque_import_file — 从本地文件导入

### 端点

`POST /api/v2/repos/:book_id/docs`（内部调用，创建文档）  
`POST /api/upload/attach`（upload_assets 模式，需 Cookie）

### 三种模式

| 模式 | 说明 | 适用场景 |
|------|------|---------|
| `direct` | 原样导入，不处理附件和图片 | 纯 Markdown 文件 |
| `upload_assets` | 本地图片/附件上传到语雀 CDN，替换路径后导入 | 含本地图片的 Markdown |
| `embed_assets` | 附件（docx/xlsx/pptx/pdf）解析内容创建子文档，替换引用为语雀链接 | 含 Office 附件的文档 |

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `file_path` | string | ✅ | 本地文件绝对路径（`.md` / `.html`）；文件不存在报 `FILE_NOT_FOUND`，读失败报 `READ_ERROR` |
| `book_id` | string | ✅ | 目标知识库 ID 或 namespace |
| `paths` | string[] | ✅ | TOC 目录路径，如 `["收集/技术"]`；1-5 个（超过 5 个截断为前 5 个），空数组报 `INVALID_PATHS`；也接受 JSON 字符串 `"[\"收集/技术\"]"` |
| `mode` | string | ❌ | 导入模式：`direct` / `upload_assets` / `embed_assets`，默认 `direct`；其他取值直接报错 |
| `title` | string | ❌ | 文档标题，默认取文件名去扩展名；都取不到时为 `无标题` |
| `slug` | string | ❌ | 自定义文档 slug，省略则由语雀自动生成 |
| `format` | string | ❌ | 文档格式：`markdown` / `lake` / `html`，默认 `markdown` |

### 返回

```json
{
  "mode": "upload_assets",
  "source_file": "D:/docs/demo.md",
  "title": "demo",
  "book_id": "80346623",
  "paths": ["收集/技术"],
  "assets": {
    "total": 4,
    "uploaded": 3,
    "embedded": 1,
    "failed": 0,
    "details": [
      { "original": "images/a.png", "type": "image", "cdnUrl": "https://cdn.nlark.com/xxx" },
      { "original": "files/spec.pdf", "type": "attachment", "embedDocId": 654321, "embedDocSlug": "spec" }
    ]
  },
  "results": [
    { "path": "收集/技术", "doc_id": 123456, "slug": "abc123" }
  ],
  "total": 1,
  "success": 1,
  "failed": 0
}
```

- 没有顶层 `doc_id` / `slug` / `images_uploaded` / `attachments_embedded` 字段：单篇结果在 `results[]` 里，资源统计在 `assets` 里。
- `results[]` 每个 path 一条，成功含 `doc_id` / `slug`，失败含 `error`；TOC 挂载失败但文档已建时多一个 `warning`。
- `assets.total` 是本地引用总数；`assets.details[]` 逐条给出 `original` / `type`，外加 `cdnUrl`（上传成功）、`embedDocId` + `embedDocSlug`（附件转文档）或 `error`（失败）。
- `upload_assets` 模式缺 Cookie / ctoken 时直接返回 `{ "error": "NO_COOKIE", … }`，不建文档。
- `embed_assets` 的子文档链接按知识库真实 namespace 生成：`https://www.yuque.com/{login 或 group}/{book_slug}/{doc_slug}`（namespace 取自 `GET /repos/{book_id}`）。解析不到 namespace 时**不会**退回用数字 `book_id` 拼链接（那一定是 404），而是正文保留原引用、`assets.details[]` 该条带 `error`，顶层另给一个 `warning`（`doc/import-file.ts:175-191`）。
- `embed_assets` 模式里的图片也会上传到 CDN 并回填 `cdnUrl`（`doc/import-file-utils.ts` 调 `uploadImage`）；缺 Cookie 时该条记 `error`，不会出现「统计 failed=0 但图片仍指向本地路径」。
- 资源处理失败不再一律报 `NO_COOKIE`：只有错误文本含 cookie / ctoken 才是 `NO_COOKIE`，其余（文件不存在、路径越界、格式不支持）按 `ASSET_ERROR` 透传原始错误与 `code`。
- `format` 只接受 `markdown` / `lake` / `html`，其他值直接报 `INVALID_FORMAT`（不会再按 markdown 清洗却以别的格式入库）。

---

## yuque_import_url — 从 URL 导入

### 端点

`POST /api/v2/repos/:book_id/docs`（内部调用）  
`PUT /api/v2/repos/:book_id/toc`（挂载到目录）

### 流程

1. 抓取网页内容 → 清洗为 Markdown
2. 创建文档到目标知识库
3. 挂载到指定 TOC 路径

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `book_id` | string | ✅ | 目标知识库 ID 或 namespace |
| `url` | string | ✅ | 公网 HTTP/HTTPS 网页 URL。仅允许 DNS 结果全为公网地址的主机，直接连接已校验 IP；禁止 URL 凭据、内网地址和重定向。30 秒总时限、10 MiB 正文上限 |
| `paths` | string[] | ✅ | TOC 目录路径，1-5 个（超过 5 个截断），空数组报 `INVALID_PATHS` |
| `title` | string | ❌ | 文档标题，默认取网页 `<title>`，取不到时用域名 |
| `format` | string | ❌ | 文档格式：`markdown` / `html`，默认 `markdown` |

### 返回

```json
{
  "source_url": "https://example.com/article",
  "source_title": "页面标题",
  "title": "页面标题",
  "book_id": "80346623",
  "paths": ["收集/技术文章"],
  "results": [
    { "path": "收集/技术文章", "doc_id": 123456, "slug": "abc123" }
  ],
  "total": 1,
  "success": 1,
  "failed": 0
}
```

- `source_title` 是抓取到的网页标题，`title` 是最终落库标题（传了 `title` 则为传入值）。
- 正文末尾会自动追加「原文」链接；`results[]` 失败项带 `error`，TOC 挂载异常带 `warning`。

---
