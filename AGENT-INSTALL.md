# AGENT-INSTALL.md — yuque-ai-mcp 安装指南

## 概述

yuque-ai-mcp 是一个基于 [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) 的语雀全功能 MCP Server。

当前版本：**v4.0.3** | 工具数：**65** | 域：**13**

## 前置条件

| 要求 | 说明 |
|------|------|
| Node.js | ≥ 18.x（推荐 20+） |
| npm | 随 Node.js 自带 |
| 语雀账号 | 需要 API Token |
| git | 克隆仓库用 |

## 安装步骤

### 1. 克隆仓库

```bash
git clone https://github.com/yehuoshun/yuque-ai-mcp.git
cd yuque-ai-mcp/server
```

### 2. 安装依赖

```bash
npm install
```

### 3. 编译

```bash
npm run build
```

编译产物输出到 `server/dist/`。

### 4. 配置

```bash
# 复制示例配置文件
cp ../config/config.example.json ../config/config.json
```

编辑 `config/config.json`：

```json
{
  "token": "你的语雀 API Token",
  "api_base": "https://www.yuque.com/api/v2",
  "toc_cache_ttl_minutes": 60,
  "cookie": "可选，回收站/上传功能需要。浏览器登录后 F12 → Application → Cookies → 复制完整 Cookie 字符串",
  "ctoken": "可选，从 Cookie 中提取 yuque_ctoken 的值",
  "login": "可选，语雀登录名；部分浏览器 Web API 请求需要"
}
```

> ⚠️ `toc_cache_ttl_minutes` 控制 TOC 缓存 TTL（默认 60 分钟），调高减少 API 调用，调低获取更新鲜数据。

#### 获取 Token

1. 登录 [语雀](https://www.yuque.com)
2. 进入个人设置 → [Token](https://www.yuque.com/settings/tokens)
3. 创建 Token，至少勾选 `scope:read` 和 `scope:write`

#### 获取 Cookie（可选）

仅回收站和文件上传功能需要：

1. 浏览器登录 [yuque.com](https://www.yuque.com)
2. F12 → Application → Cookies → 复制完整 Cookie 字符串
3. 从 Cookie 中找到 `yuque_ctoken` 的值填入 `ctoken`

### 5. 启动

```bash
# Stdio 模式（生产）
npm start

# Stdio 模式（开发，tsx 热重载）
npm run dev

# HTTP SSE 模式（开发，端口 3099，tsx 热重载，同样必须设置 YUQUE_MCP_HTTP_TOKEN）
export YUQUE_MCP_HTTP_TOKEN="<随机字符串>"
npm run dev:http

# HTTP SSE 模式（生产，端口 3099）
npm run start:http
```

#### 启动模式

| 模式 | 命令 | 场景 | 说明 |
|------|------|------|------|
| **stdio**（生产） | `npm start` | MCP Client 子进程启动 | 标准 MCP 协议，适合 Claude Desktop、Cursor、OpenClaw 等 |
| **stdio**（开发） | `npm run dev` | 开发调试 | tsx 热重载 |
| **HTTP SSE**（开发） | `npm run dev:http` | 开发调试 | 端口 3099，tsx 热重载，**同样必须设置 YUQUE_MCP_HTTP_TOKEN**（与生产同一入口） |
| **HTTP SSE**（生产） | `npm run start:http` | 独立 HTTP 服务 | 端口 3099，**必须设置 YUQUE_MCP_HTTP_TOKEN**，默认只绑 127.0.0.1 |

## 验证安装

### 健康检查（HTTP 模式）

```bash
curl http://localhost:3099/health
```

正常返回：

```json
{"status":"ok","version":"4.0.3","tools":65,"domains":{"user":3,"search":3,"group":3,"doc":15,"toc":3,"repo":8,"statistic":4,"note":4,"recycle":3,"upload":1,"board":3,"mine":7,"web_doc":8}}
```

### 工具列表验证

服务启动后可通过 MCP Client 的 `list_tools` 或 `tools/list` 接口查看全部 65 个工具。

## 集成到 MCP Client

### OpenClaw

在 `config.json` 的 `plugins.entries.mcp` 中添加：

```json
{
  "yuque": {
    "transport": "stdio",
    "command": "node",
    "args": ["/path/to/yuque-ai-mcp/server/dist/index.js"],
    "cwd": "/path/to/yuque-ai-mcp/server"
  }
}
```

或使用 HTTP 模式（服务端须先设置 `YUQUE_MCP_HTTP_TOKEN`；能设请求头的客户端用 `Authorization: Bearer <token>`）：

```json
{
  "yuque": {
    "transport": "http",
    "url": "http://127.0.0.1:3099/sse?token=<YUQUE_MCP_HTTP_TOKEN>"
  }
}
```

### Claude Desktop

在 Claude Desktop 的 MCP 配置文件中添加：

```json
{
  "mcpServers": {
    "yuque": {
      "command": "node",
      "args": ["/path/to/yuque-ai-mcp/server/dist/index.js"],
      "cwd": "/path/to/yuque-ai-mcp/server"
    }
  }
}
```

### Cursor

在 Cursor 的 MCP 配置中添加上述同样的 stdio 配置。

## 配置参考

### 完整配置项

| 配置 | 类型 | 必填 | 说明 |
|------|------|:----:|------|
| `token` | string | ✅ | 语雀 API Token |
| `api_base` | string | ❌ | API 基地址，默认 `https://www.yuque.com/api/v2` |
| `cookie` | string | ❌ | 浏览器 Cookie 字符串（回收站/上传/web_doc/mine 需要） |
| `ctoken` | string | ❌ | 从 Cookie 中提取的 `yuque_ctoken` 值 |
| `login` | string | ❌ | 语雀登录名（浏览器 Web API 请求的 `x-login` 头，部分接口需要） |
| `toc_cache_ttl_minutes` | number | ❌ | TOC 缓存 TTL，默认 60 |

