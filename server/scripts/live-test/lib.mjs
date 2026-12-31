/**
 * 真机 E2E：连真实语雀，新建一个临时知识库，按主链路把工具跑一遍，逐项断言，最后汇总。
 *
 * 与 scripts/smoke-http.mjs 的分工：smoke 只证明进程能起、握手能通，不碰业务；
 * 这个脚本要证明「工具真的能在真账号上把知识库建出来、文档写进去、目录挪动、搜索命中、附件传上去」。
 *
 * 用法：
 *   YUQUE_LIVE_CONFIG=/path/to/config.json node scripts/live-test.mjs [--keep-repo] [--out DIR]
 *   --keep-repo  显式保留临时知识库（默认删除；清理失败会 FAIL，删库不可逆）
 *   --allow-note-residue  额外创建/更新小记；API 无删除能力，测试后需自行在 UI 清理（默认跳过）
 * 产物默认在工作区根 tmp/yuque-ai-mcp/live-e2e-<时间戳>，不落仓库内，防止真机产物被误提交；--out 可覆盖。
 * 前置：dist 已构建（npm run build）；config 里要有 token，web 类检查需要 cookie/ctoken。
 * 退出码：0 = 全过（或仅 SKIP）；1 = 有 FAIL。
 * 拆分说明：环境搭建（MCP client、断言记录、结果解析助手）、临时库清理与收尾汇总
 * 都收在这里；测试步骤本体拆在同目录 steps-a.mjs / steps-b.mjs，
 * 入口仍是 scripts/live-test.mjs，用法与清理语义不变。
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, writeFileSync, existsSync, statSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = resolve(here, "..", ".."); // lib 在 scripts/live-test/ 下，比原单文件深一层

export async function createEnv() {
const argv = process.argv.slice(2);
const keepRepo = argv.includes("--keep-repo");
const outIdx = argv.indexOf("--out");
const OUT = outIdx !== -1 ? resolve(argv[outIdx + 1]) : resolve(serverRoot, "../../../tmp/yuque-ai-mcp/live-e2e-" + Date.now());
const CFG = process.env.YUQUE_LIVE_CONFIG || resolve(process.cwd(), "yuque-config.json");

if (!existsSync(CFG)) {
  console.error("缺少配置文件：" + CFG + "\n请设置 YUQUE_LIVE_CONFIG 指向带 token 的配置。");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const checks = [];
const add = (name, ok, detail) => {
  checks.push({ name, ok, detail: String(detail ?? "").replace(/\s+/g, " ").slice(0, 240) });
  console.log((ok === "skip" ? "SKIP " : ok ? "PASS " : "FAIL ") + name + (detail ? "  ::  " + String(detail).replace(/\s+/g, " ").slice(0, 160) : ""));
};

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/index.js", "--config", CFG],
  cwd: serverRoot,
  stderr: "pipe",
  // 导出工具的围栏根本默认 process.cwd()（server/），这里把它放宽到本次产物目录，避免 OUT 之外落盘
  env: { ...process.env, YUQUE_EXPORT_ROOT: OUT },
});
const client = new Client({ name: "live-e2e", version: "1.0.0" });
await client.connect(transport);

/** 调工具：返回 { isError, text, obj }，obj 为解析后的 JSON（解析失败为 null）。 */
async function call(name, args = {}) {
  try {
    const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
    const text = (r.content ?? []).map((x) => x.text ?? "").join("\n");
    let obj = null;
    try { obj = JSON.parse(text); } catch { /* 纯文本结果 */ }
    return { isError: !!r.isError, text, obj };
  } catch (e) {
    return { isError: true, text: "THROW: " + (e?.message ?? e), obj: null };
  }
}
const payload = (r) => (r.obj && typeof r.obj === "object" && "data" in r.obj ? r.obj.data : r.obj);
const pick = (o, k) => (o && typeof o === "object" ? (o[k] ?? (o.data ? o.data[k] : undefined)) : undefined);
const deep = (o, path) => path.split(".").reduce((acc, k) => (acc == null ? acc : acc[k]), o);
const arrayPayload = (r) => Array.isArray(payload(r)) ? payload(r) : (payload(r)?.data ?? []);
const isCookieIssue = (r) => r.isError && /\bNO_COOKIE\b|cookie_required|ctoken_required|Cookie required|未配置.*(?:cookie|ctoken)/i.test(r.text);
const isNotFound = (r) => r.isError && /\b404\b|book_not_found|Not found — entity does not exist/i.test(r.text);
const MARK = "LIVE-E2E-" + Date.now().toString(36).toUpperCase();
const SEARCH_TOKEN = "E2E" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 8).toUpperCase();

const state = {
  bookId: null,   // 临时库 id，建库成功后写入
  bookSlug: "",
  login: null,
  docs: [],       // 步骤 2 建出的三篇文档，供后半段与清理使用
};

/** 测试项刚删除，位于回收站最新一页；只按本次 state.bookId 过滤，不扫描或销毁其他项目。 */
async function listRecentRecycles() {
  return call("yuque_list_recycles", { offset: 0, limit: 100 });
}

async function cleanupLiveRepo() {
  if (!state.bookId || state.bookId === "undefined") return;
  if (keepRepo) {
    add("默认清理临时库", "skip", "显式传入 --keep-repo，保留 book_id=" + state.bookId);
    return;
  }

  let docsCleanupOk = true;
  const active = await call("yuque_list_docs", { book_id: state.bookId, offset: 0, limit: 100 });
  const activeDocs = arrayPayload(active);
  if (active.isError) {
    docsCleanupOk = false;
  } else {
    for (const doc of activeDocs) {
      const deleted = await call("yuque_delete_doc", { book_id: state.bookId, id: String(doc.id), confirm: "DELETE" });
      if (deleted.isError) docsCleanupOk = false;
    }
  }
  const activeAfter = await call("yuque_list_docs", { book_id: state.bookId, offset: 0, limit: 100 });
  const remaining = arrayPayload(activeAfter);
  add("清理本次全部文档（含复制/导入）", docsCleanupOk && !activeAfter.isError && remaining.length === 0,
    active.isError ? "清理前列表失败: " + active.text : activeAfter.isError ? "清理后列表失败: " + activeAfter.text : `remaining=${remaining.length} deleted_ok=${docsCleanupOk}`);

  const dr = await call("yuque_delete_repo", { book_id: state.bookId, confirm: "DELETE" });
  add("delete_repo 删除临时库", !dr.isError, dr.text.slice(0, 100));

  const repos = await call("yuque_list_repos", { login: state.login, offset: 0, limit: 100 });
  const repoItems = arrayPayload(repos);
  add("回读用户 repos 不含临时库", !repos.isError && !repoItems.some((repo) => String(repo.id) === String(state.bookId)),
    repos.isError ? repos.text : `returned=${repoItems.length}`);

  const repoDocs = await call("yuque_list_docs", { book_id: state.bookId, offset: 0, limit: 100 });
  const repoDocsOk = isNotFound(repoDocs) || (!repoDocs.isError && arrayPayload(repoDocs).length === 0);
  add("回读已删 repo docs（仅 404 可视为不存在）", repoDocsOk,
    isNotFound(repoDocs) ? "404/not-found" : repoDocs.isError ? repoDocs.text : `remaining=${arrayPayload(repoDocs).length}`);

  const recycleFilter = (item) => String(item?.book?.id ?? item?.target_id ?? "") === String(state.bookId);
  const rec = await listRecentRecycles();
  if (isCookieIssue(rec)) {
    add("回收站清理与回读", "skip", "缺 cookie/ctoken；待主审真机处理 book_id=" + state.bookId);
  } else if (rec.isError) {
    add("回收站清理与回读", false, rec.text);
  } else {
    const targets = (payload(rec)?.items ?? []).filter(recycleFilter);
    let destroySucceeded = 0;
    let destroyFailed = 0;
    for (const item of targets) {
      const destroyed = await call("yuque_destroy_recycle", { recycle_id: String(item.id), confirm: "DELETE" });
      if (destroyed.isError) destroyFailed += 1;
      else destroySucceeded += 1;
    }
    const recAfter = await listRecentRecycles();
    const left = recAfter.isError ? null : (payload(recAfter)?.items ?? []).filter(recycleFilter);
    // 销毁父项可能级联清理旧快照里的子项；幂等清理以最终回读无残留为准。
    add("销毁本次临时库的回收站项", !recAfter.isError && left.length === 0,
      recAfter.isError ? recAfter.text : `initial=${targets.length} succeeded=${destroySucceeded} failed=${destroyFailed} remaining=${left.length}`);
    add("回读回收站无本次测试项", !recAfter.isError && left.length === 0,
      recAfter.isError ? recAfter.text : `remaining=${left.length}`);
  }
}


  // 收尾：清理临时库（自建自删语义），写结果报告并按退出码约定退出进程
  async function finalize() {
  try { await cleanupLiveRepo(); } catch (e) { add("清理临时库中断", false, e?.message ?? String(e)); }
  const pass = checks.filter((c) => c.ok === true).length;
  const fail = checks.filter((c) => c.ok === false).length;
  const skip = checks.filter((c) => c.ok === "skip").length;
  const report = { when: new Date().toISOString(), mark: MARK, bookId: state.bookId, login: state.login, out: OUT, pass, fail, skip, checks };
  writeFileSync(resolve(OUT, "live-e2e-result.json"), JSON.stringify(report, null, 2));
  console.log("\n---- " + pass + " PASS / " + fail + " FAIL / " + skip + " SKIP ----");
  console.log("book_id=" + state.bookId + "  产物=" + OUT);
  await client.close().catch(() => {});
  process.exit(fail === 0 ? 0 : 1);
}

  return {
    call, add, checks, payload, pick, deep, arrayPayload, isCookieIssue, isNotFound,
    MARK, SEARCH_TOKEN, OUT, argv, state, cleanupLiveRepo, finalize,
    client, close: () => client.close().catch(() => {}),
    deps: { resolve, existsSync, statSync, createHash, readFileSync, writeFileSync, mkdirSync },
  };
}
