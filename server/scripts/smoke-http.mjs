#!/usr/bin/env node
// CI 冒烟：启动本地 HTTP 模式，验证鉴权、完整 MCP 握手、工具清单和参数校验。
// 全程只连本进程；参数校验失败必须在工具 handler 之前发生，不访问真实语雀。
// 用法：node scripts/smoke-http.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";

const TOKEN = "smoke-" + Math.random().toString(16).slice(2);
const PORT = 3099 + Math.floor(Math.random() * 500);
const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const smokeRoot = resolve(serverRoot, "../../tmp/yuque-ai-mcp");
mkdirSync(smokeRoot, { recursive: true });
const dir = mkdtempSync(resolve(smokeRoot, "smoke-"));
const cfg = resolve(dir, "yuque-config.json");
writeFileSync(cfg, JSON.stringify({ token: "dummy-token-for-smoke", api_base: "https://www.yuque.com/api/v2" }));

const child = spawn(process.execPath, ["dist/http.js", "--config", cfg], {
  env: { ...process.env, YUQUE_MCP_HTTP_TOKEN: TOKEN, PORT: String(PORT) },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
child.stdout.on("data", (d) => (out += d));
child.stderr.on("data", (d) => (out += d));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail).slice(0, 240) });
let client;

try {
  let up = false;
  for (let i = 0; i < 40; i++) {
    await wait(250);
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (r.ok) { up = true; add("服务启动并响应 /health", true, r.status); break; }
    } catch {}
  }
  if (!up) throw new Error("服务启动失败: " + out.slice(-300));

  const sseNoAuth = await fetch(`http://127.0.0.1:${PORT}/sse`);
  add("/sse 无凭据 401 且不回 CORS 通配", sseNoAuth.status === 401 && !sseNoAuth.headers.get("access-control-allow-origin"), sseNoAuth.status);
  const health = await fetch(`http://127.0.0.1:${PORT}/health`);
  add("/health 公开可达", health.ok, health.status);

  // Client.connect 会完成 initialize 并发送 notifications/initialized；成功返回不只是 POST 202 入队。
  const transport = new SSEClientTransport(new URL(`http://127.0.0.1:${PORT}/sse?token=${encodeURIComponent(TOKEN)}`));
  client = new Client({ name: "smoke", version: "1" });
  await client.connect(transport);
  const serverInfo = client.getServerVersion();
  add("MCP initialize/initialized 完成", serverInfo?.name === "yuque-ai-mcp", JSON.stringify(serverInfo ?? null));

  const listed = await client.listTools(undefined, { timeout: 5000 });
  const names = (listed.tools ?? []).map((tool) => tool.name);
  add("tools/list 返回 65 个唯一工具", names.length === 65 && new Set(names).size === 65, `total=${names.length} unique=${new Set(names).size}`);

  // id 声明为 string；传 number 应由 MCP/Zod 拒绝，绝不能进入 handler 或调用 dummy token 对应的 API。
  let validationRejected = false;
  let validationDetail = "call unexpectedly resolved";
  try {
    const result = await client.callTool({ name: "yuque_get_doc", arguments: { id: 123 } }, undefined, { timeout: 5000 });
    validationDetail = `resolved isError=${!!result.isError}`;
    const text = (result.content ?? []).map((item) => item.text ?? "").join("\n");
    // 当前 SDK 将 handler 前的 Zod InvalidParams 包装成 isError 文本，而非 JSON-RPC throw。
    validationRejected = !!result.isError && /MCP error -32602: Input validation error: Invalid arguments for tool yuque_get_doc/.test(text);
    validationDetail = `resolved isError=${!!result.isError} text=${text}`;
  } catch (error) {
    validationRejected = error?.code === -32602 && /Invalid arguments for tool yuque_get_doc/.test(error?.message ?? "");
    validationDetail = `code=${error?.code} message=${error?.message ?? error}`;
  }
  add("非法参数在 handler 前被 MCP/Zod 拒绝", validationRejected, validationDetail);
} catch (error) {
  add("smoke 执行中断", false, error?.stack ?? error);
} finally {
  if (client) await client.close().catch(() => {});
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    wait(1200),
  ]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
}

let failed = 0;
for (const c of checks) {
  console.log((c.ok ? "PASS" : "FAIL") + "  " + c.name + "  ::  " + c.detail);
  if (!c.ok) failed++;
}
if (out && failed > 0) console.error(out.slice(-1000));
console.log(`---- ${checks.length - failed}/${checks.length} PASS ----`);
process.exit(failed === 0 ? 0 : 1);
