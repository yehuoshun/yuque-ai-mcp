# 语雀 OpenAPI 参考

> 基地址：`https://www.yuque.com/api/v2`

> **工具输出惯例**：本文覆盖 7 个 doc 工具 —— `yuque_list_docs` / `yuque_create_doc` / `yuque_get_doc` / `yuque_update_doc` / `yuque_delete_doc` / `yuque_get_doc_versions` / `yuque_get_doc_version_detail`，七者的 `inputSchema` 都带 `raw`（boolean，默认 `false`）。默认只返回裁剪后的常用字段，`raw=true` 时原样透传语雀返回的完整 JSON。各节「返回结构」列的是**语雀原始响应体**，不等于工具默认输出；工具实际输出见各节「工具行为」。

> 本文件为文档工具 API 索引，正文按职责拆分：
> - [list-create.md](doc_api/list-create.md) — 获取文档列表、创建文档
> - [detail-update-delete.md](doc_api/detail-update-delete.md) — 文档详情、更新、删除
> - [versions.md](doc_api/versions.md) — 文档历史版本列表与详情

