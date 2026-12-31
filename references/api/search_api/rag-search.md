<!-- 拆分自 references/api/search_api.md 的「RAG 检索」章节 -->

## RAG 检索（`yuque_rag_search`）

> 端点：并发复用 `GET /api/v2/search` + 逐篇 `GET /api/v2/repos/docs/{id}`（Token 认证，不需要 Cookie）。
> 实现：`server/src/search/rag-search.ts`、`server/src/search/rag-search-utils.ts`。

**用途**：调用方 LLM 先自己生成 5–10 个关键词，本工具并发搜索、按 `doc_id` 去重合并，再取前 N 篇正文一次性返回，省掉多轮 `search` + `get_doc` 往返（总结由调用方 LLM 做，工具不做生成）。

### 参数

| 参数 | 类型 | 说明 | 默认 / 上限 |
|------|------|------|-------------|
| `keywords` | string | **必填**。关键词串，分隔符为逗号 `,`、中文逗号 `，`、顿号 `、` 或空白 | - |
| `scope` | string | 搜索范围，语义同 `yuque_search` 的 `scope`（`group` 或 `group/book_slug`），留空全局 | - |
| `creator` | string | 仅搜指定作者 login | - |
| `max_results` | number | 合并去重后返回的结果条数 | 默认 10，上限 50 |
| `fetch_docs` | number | 额外取前 N 篇正文 | 默认 3，上限 10 |

关键词预处理（`normalizeKeywords`）：先去掉 `[](){}`、中英文引号、书名号一类纯符号；含 `-` `.` `_` 的关键词会**同时**生成「符号换空格」和「符号删掉」两个变体（语雀分词器对这类符号几乎不命中）；去重后最多保留 **10 个**关键词，多给的会被截断，实际使用的列表回显在 `meta.keywords_used`。

### 返回结构

```json
{
  "meta": {
    "total": 10,
    "method": "rag_search",
    "keywords_used": ["符号过滤后实际使用的关键词"],
    "raw_keywords": ["调用方传入的原始关键词"],
    "docs_fetched": 3,
    "errors": ["某一路搜索/取正文失败的原因（全部成功时该键不出现）"]
  },
  "data": [
    {
      "id": 0,
      "doc_id": 0,
      "title": "去 <em> 的标题",
      "summary": "去 <em> 的摘要",
      "url": "/user/book_slug/doc_slug",
      "book_name": "知识库名",
      "book_slug": "book_slug",
      "updated_at": "2024-01-01T00:00:00.000Z"
    }
  ],
  "docs": [
    {
      "doc_id": 0,
      "title": "标题",
      "body": "正文全文（上游返回什么就放什么，不额外截断）",
      "url": "https://www.yuque.com/{namespace}/{slug}",
      "book_name": "知识库名"
    }
  ]
}
```

- `data` 是各关键词返回结果按顺序交错后的合并去重列表（按 `doc_id` 去重），**不做相关性重排**。
- `docs` 是按 `data` 顺序取前 `fetch_docs` 篇的正文；单篇失败只记进 `meta.errors`，其余照常返回。
- 关键词分隔后为空数组时，直接返回 `{ "meta": { "total": 0, "method": "rag_search", "keywords_used": [], "errors": [] }, "data": [], "docs": [] }`，不请求上游。