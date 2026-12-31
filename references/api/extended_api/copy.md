<!-- 拆分自 references/api/extended_api.md -->

## yuque_copy_doc — 单文档跨库复制

### 端点

`POST /api/v2/repos/:book_id/docs`（创建目标文档）  
`PUT /api/v2/repos/:book_id/toc`（挂载到目录）

### 流程

Agent 通过 `yuque_get_doc` 拉取源文档 → 清洗内容 → 调用本工具创建副本。

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `target_book_id` | string | ✅ | 目标知识库 ID 或 namespace |
| `title` | string | ✅ | 文档标题 |
| `body` | string | ✅ | 文档内容（Agent 清洗后） |
| `format` | string | ✅ | 格式：`markdown` / `lake` / `html` |
| `paths` | string[] | ✅ | 目录路径数组，1-5 个（超过 5 个截断）；空数组报 `INVALID_PATHS`；也接受 JSON 字符串 |
| `source_url` | string | ❌ | 源文档 URL，追尾为脚注链接 |
| `source_title` | string | ❌ | 源文档标题，用于脚注 |

### 返回

```json
{
  "title": "文档标题",
  "target_book_id": "80346623",
  "paths": ["Java/Spring"],
  "results": [
    { "path": "Java/Spring", "doc_id": 123456, "slug": "abc123" }
  ],
  "total": 1,
  "success": 1,
  "failed": 0
}
```

---

## yuque_copy_repo — 批量跨库复制

### 端点

`GET /api/v2/repos/:book_id/docs`（获取源库文档列表）  
`POST /api/v2/repos/:book_id/docs`（逐篇创建）  
`PUT /api/v2/repos/:book_id/toc`（逐篇挂载）

### 流程

1. Agent 分析源库文档，决定分类和清洗规则
2. Agent 传入 `documents` 文档对象数组（含 title/body/format/paths）；旧客户端也可传 JSON 字符串
3. 工具批量创建文档并挂载到 TOC

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `target_book_id` | string | ✅ | 目标知识库 ID 或 namespace |
| `documents` | string | ✅ | JSON 数组（也接受数组类型），每个元素含 `title`/`body`/`format`/`paths`，可选 `source_url`/`source_title`（追尾为脚注链接）；空数组报 `INVALID_DOCUMENTS`；每个元素的 `paths` 超过 5 个截断 |
| `raw` | boolean | ❌ | schema 已声明，但当前 handler 未读取该参数，固定返回下面的精简结构 |

### 返回

```json
{
  "target_book_id": "80346623",
  "total_docs": 10,
  "total_copies": 10,
  "total_failed": 0,
  "details": [
    {
      "title": "文档1",
      "paths": ["分类A"],
      "results": [
        { "path": "分类A", "doc_id": 123456, "slug": "abc123" }
      ]
    }
  ]
}
```

- `total_copies` / `total_failed` 按「文档 × path」逐条计数：同一篇文档复制到 2 个目录记为 2 次。
- `details[].results[]` 失败项带 `error`，TOC 挂载异常带 `warning`；元素的 `paths` 为空时该条 results 为 `[{ "path": "", "error": "paths 为空" }]`。

---

## yuque_embed_url — 嵌入阅读器 URL

### 端点

无（纯工具函数，基于语雀嵌入文档阅读器规范）

### 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `from` | string | ✅ | 调用方应用名，拼进 URL 的 `from` 参数；缺失报 `from is required` |
| `url` | string | ❌ | 语雀文档完整 URL（与 doc_id + book_id 二选一）；原有 query 会被清空后重新拼接 |
| `doc_id` | string | ❌ | 文档 ID（需配合 book_id） |
| `book_id` | string | ❌ | 知识库 ID 或 namespace（如 `yuque/developer`），与 doc_id 搭配使用 |
| `title` | number | ❌ | 是否显示标题：1=显示，0=隐藏；不传按语雀默认（显示） |
| `outline` | number | ❌ | 是否显示大纲侧栏：1=显示，0=隐藏；不传按语雀默认（显示） |
| `translate` | string | ❌ | 翻译语种：`en`/`zh`/`ru`/`pt`/`es`/`fr`/`ja`/`ar`/`de`/`it`/`ko`/`tr`/`vi`/`pl`/`he`/`id`/`hi`/`nl`/`th` |

`url` 与 `doc_id` + `book_id` 都没给时直接返回错误（`isError: true`）：`{ "error": "请提供 url 或 (doc_id + book_id) ...", "usage": { "url": "…", "from": "your_appname" } }`。

### 返回

```json
{
  "embed_url": "https://www.yuque.com/yuque/developer/embed?view=doc_embed&from=myapp",
  "iframe_code": "<iframe src=\"https://www.yuque.com/yuque/developer/embed?view=doc_embed&from=myapp\" width=\"100%\" height=\"600\" frameborder=\"0\"></iframe>",
  "params": {
    "view": "doc_embed",
    "from": "myapp",
    "title": "默认（显示）",
    "outline": "默认（显示）",
    "translate": "无"
  },
  "note": "嵌入模式仅支持公开文档，私密文档请通过 API 获取内容后自行渲染 / Embed mode only supports public documents. For private docs, fetch content via API and render yourself.",
  "supported_languages": { "en": "英语", "zh": "中文", "ru": "俄罗斯语" }
}
```

`embed_url` 固定为 `<文档地址>?view=doc_embed&from=<from>`（`title` / `outline` / `translate` 传了才追加）；`params` 里未传的项显示为 `默认（显示）` 或 `无`，`supported_languages` 列出全部 19 个语种（`doc/embed-url.ts:127-147` 的映射只有 19 个键，同文前面列的 19 个语种是对的）。

---
