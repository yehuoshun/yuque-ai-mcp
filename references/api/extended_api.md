# 扩展工具 API 参考

> 本章节记录 MCP 封装的扩展工具（非语雀原生 OpenAPI），这些工具基于原生 API 组合实现复杂功能。

---

## 工具索引

| 工具 | 域 | 说明 |
|------|-----|------|
| `yuque_import_file` | doc | 从本地文件导入文档（三种模式） |
| `yuque_import_url` | doc | 从网页 URL 导入文档 |
| `yuque_export_doc` | doc | 导出单篇文档为 Markdown 文件（不含资源下载） |
| `yuque_export_resources` | doc | 下载文档中的图片/附件到本地目录 |
| `yuque_export_repo` | repo | 批量导出知识库为 Markdown |
| `yuque_copy_doc` | doc | 单文档跨知识库复制 |
| `yuque_copy_repo` | repo | 批量跨知识库复制 |
| `yuque_embed_url` | doc | 生成文档嵌入阅读器 URL |
| `yuque_batch_get_docs` | doc | 批量获取文档详情（并发） |
| `yuque_batch_get_repos` | repo | 批量获取知识库详情（并发） |

---

> 正文按职责拆分：[import.md](extended_api/import.md)（导入） · [export.md](extended_api/export.md)（导出） · [copy.md](extended_api/copy.md)（复制与嵌入） · [batch.md](extended_api/batch.md)（批量获取）；[错误处理](#错误处理)保留在本文件。

## 错误处理

所有扩展工具共用 `references/api/errors.md` 中的错误码体系。网络异常、Token 过期、限流等错误会以统一格式返回。
