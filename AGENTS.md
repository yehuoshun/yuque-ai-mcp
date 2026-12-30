# 项目约定：yuque-ai-mcp

> 本文件写**给后续 agent 会话**的硬约定，优先于 README 中的一般说明。

## 真机实测隔离（铁律）

- **测试一律自建知识库**：任何文档写操作（建、改、删、移动、批量、导入、导出回写等）前，先建临时库（`POST /users/{uid}/repos` 或 `yuque_create_book`），命名带 `auto-test-<ts>` / `LIVE-E2E-<ts>` 前缀，**所有写操作只在临时库内进行**。
- **禁止在老板在用的真实知识库做写操作**：既有库只允许**只读**探测（列文档、读正文、读历史版本）；确需写路径验证时，先自建临时库并在其中重建样本，不许拿真实库当试验场。
- **测完即清理，且核到两层**：
  - 活跃空间：删临时库内文档 + 删临时库本身，回读 `/users/{uid}/repos`、`/repos/{id}/docs` 确认；
  - 回收站：`GET /api/mine/recycles` 确认测试项不存在，必要时 `DELETE /api/mine/recycles/{id}`（不可恢复，需 `confirm="DELETE"`）。
  - 语雀“删除”= 移入回收站，不是彻底删除；只删不进回收站核对等于没清干净。
- `server/scripts/live-test.mjs` 自带 `create_repo → 文档 CRUD → delete_repo` 流程，保持“自建库、用完即删”语义，不要改成在既有库上跑。

## 实测环境要点

- 运行期配置在 `server/config/config.json`（**不入库**）：`token` / `api_base` / `cookie` / `ctoken` / `toc_cache_ttl_minutes`。`config/` 目录另有生产凭据，实测用 `YUQUE_LIVE_CONFIG` 指向副本，别把凭据复制进仓库。
- 本机外网 fetch 偶被阻断：`import-url` 这类抓取工具实测可起本地 `node:http` 服务（`127.0.0.1` 随机端口）供抓取，覆盖“抓取→清洗→建文档→挂 TOC”全链路。
- 版本 diff 实测：`GET /doc_versions?doc_id=<id>` 取版本列表，`GET /doc_versions/{id}` 取版本详情（正文在 `data.body`）。
- 回收站是 Web API（`/api/mine/recycles`），走 cookie + ctoken；v2 OpenAPI 里没有回收站端点。

## 代码形态

- 仓库内每个代码文件和 Markdown 文件均不得超过 300 行；超出时按职责拆分，门面保留原公开名。

## 交付节奏

- 一项一分支一交付：方案先给用户审 → 改 → `tsc --noEmit` + `build` → 真机实测 → `ocr delegate` 审核 → 合入 `main` 并推送 → 删分支。
- 审核报告写工作区根 `tmp/yuque-ai-mcp/ocr-review-<范围>.md`。