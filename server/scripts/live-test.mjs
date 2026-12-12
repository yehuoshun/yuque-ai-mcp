#!/usr/bin/env node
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
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdirSync, writeFileSync, existsSync, statSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = resolve(here, "..");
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

let bookId = null;
let bookSlug = "";
let login = null;

/** 测试项刚删除，位于回收站最新一页；只按本次 bookId 过滤，不扫描或销毁其他项目。 */
async function listRecentRecycles() {
  return call("yuque_list_recycles", { offset: 0, limit: 100 });
}

async function cleanupLiveRepo() {
  if (!bookId || bookId === "undefined") return;
  if (keepRepo) {
    add("默认清理临时库", "skip", "显式传入 --keep-repo，保留 book_id=" + bookId);
    return;
  }

  let docsCleanupOk = true;
  const active = await call("yuque_list_docs", { book_id: bookId, offset: 0, limit: 100 });
  const activeDocs = arrayPayload(active);
  if (active.isError) {
    docsCleanupOk = false;
  } else {
    for (const doc of activeDocs) {
      const deleted = await call("yuque_delete_doc", { book_id: bookId, id: String(doc.id), confirm: "DELETE" });
      if (deleted.isError) docsCleanupOk = false;
    }
  }
  const activeAfter = await call("yuque_list_docs", { book_id: bookId, offset: 0, limit: 100 });
  const remaining = arrayPayload(activeAfter);
  add("清理本次全部文档（含复制/导入）", docsCleanupOk && !activeAfter.isError && remaining.length === 0,
    active.isError ? "清理前列表失败: " + active.text : activeAfter.isError ? "清理后列表失败: " + activeAfter.text : `remaining=${remaining.length} deleted_ok=${docsCleanupOk}`);

  const dr = await call("yuque_delete_repo", { book_id: bookId, confirm: "DELETE" });
  add("delete_repo 删除临时库", !dr.isError, dr.text.slice(0, 100));

  const repos = await call("yuque_list_repos", { login, offset: 0, limit: 100 });
  const repoItems = arrayPayload(repos);
  add("回读用户 repos 不含临时库", !repos.isError && !repoItems.some((repo) => String(repo.id) === String(bookId)),
    repos.isError ? repos.text : `returned=${repoItems.length}`);

  const repoDocs = await call("yuque_list_docs", { book_id: bookId, offset: 0, limit: 100 });
  const repoDocsOk = isNotFound(repoDocs) || (!repoDocs.isError && arrayPayload(repoDocs).length === 0);
  add("回读已删 repo docs（仅 404 可视为不存在）", repoDocsOk,
    isNotFound(repoDocs) ? "404/not-found" : repoDocs.isError ? repoDocs.text : `remaining=${arrayPayload(repoDocs).length}`);

  const recycleFilter = (item) => String(item?.book?.id ?? item?.target_id ?? "") === String(bookId);
  const rec = await listRecentRecycles();
  if (isCookieIssue(rec)) {
    add("回收站清理与回读", "skip", "缺 cookie/ctoken；待主审真机处理 book_id=" + bookId);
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
    add("销毁本次 bookId 的回收站项", !recAfter.isError && left.length === 0,
      recAfter.isError ? recAfter.text : `initial=${targets.length} succeeded=${destroySucceeded} failed=${destroyFailed} remaining=${left.length}`);
    add("回读回收站无本次测试项", !recAfter.isError && left.length === 0,
      recAfter.isError ? recAfter.text : `remaining=${left.length}`);
  }
}

try {
  // ── 0. 连通性 ──
  const hello = await call("yuque_hello");
  add("hello 连通", !hello.isError && hello.text.length > 0, hello.text.slice(0, 80));

  const me = await call("yuque_get_user");
  login = pick(payload(me), "login");
  add("get_user 拿到账号", !me.isError && !!login, "login=" + login + (me.isError ? " error=" + me.text.slice(0, 160) : ""));
  if (me.isError || !login) throw new Error("获取当前用户失败，未创建任何知识库: " + me.text.slice(0, 200));

  // ── 1. 建临时知识库 ──
  const slug = bookSlug = "mcp-live-" + Date.now().toString().slice(-8);
  const created = await call("yuque_create_repo", {
    login, name: "MCP 真机测试 " + MARK, slug, public: 0,
    description: "临时测试库（live-test.mjs 自动创建）",
  });
  bookId = String(pick(payload(created), "id") ?? "");
  add("create_repo 建库", !created.isError && !!bookId && bookId !== "undefined", "book_id=" + bookId + " slug=" + slug);
  if (!bookId || bookId === "undefined") throw new Error("建库失败，后续无法继续: " + created.text.slice(0, 200));

  const got = await call("yuque_get_repo", { book_id: bookId });
  add("get_repo 与建库一致", !got.isError && String(pick(payload(got), "id")) === bookId, "slug=" + pick(payload(got), "slug"));

  const upd = await call("yuque_update_repo", { book_id: bookId, description: "description-updated-" + MARK });
  const after = await call("yuque_get_repo", { book_id: bookId });
  add("update_repo 描述已生效", !upd.isError && String(pick(payload(after), "description") ?? "").includes(MARK), "desc=" + String(pick(payload(after), "description")).slice(0, 60));

  // ── 2. 文档 CRUD ──
  const docs = [];
  for (const t of ["A", "B", "C"]) {
    const d = await call("yuque_create_doc", { book_id: bookId, title: "文档" + t, slug: "doc-" + t.toLowerCase(), format: "markdown", body: "# 文档" + t + "\n\n" + MARK + "-" + t + " " + SEARCH_TOKEN });
    docs.push({ id: String(pick(payload(d), "id") ?? ""), title: "文档" + t, slug: "doc-" + t.toLowerCase() });
  }
  add("create_doc ×3", docs.every((d) => d.id && d.id !== "undefined"), docs.map((d) => d.title + "=" + d.id).join(" "));

  const one = await call("yuque_get_doc", { id: docs[0].id, book_id: bookId });
  add("get_doc 读到正文", !one.isError && one.text.includes(MARK + "-A"), "len=" + one.text.length);

  const updDoc = await call("yuque_update_doc", { book_id: bookId, id: docs[0].id, title: "文档A-改", body: "# 改过\n\n" + MARK + "-A2" });
  const reOne = await call("yuque_get_doc", { id: docs[0].id, book_id: bookId });
  add("update_doc 标题与正文都变了", !updDoc.isError && reOne.text.includes(MARK + "-A2") && reOne.text.includes("文档A-改"), "ok=" + !updDoc.isError);

  const listed = await call("yuque_list_docs", { book_id: bookId, offset: 0, limit: 100 });
  const listedArr = Array.isArray(payload(listed)) ? payload(listed) : (payload(listed)?.data ?? []);
  const listedIds = listedArr.map((d) => String(d.id));
  add("list_docs 含这 3 篇", !listed.isError && docs.every((d) => listedIds.includes(d.id)), "returned=" + listedArr.length);

  const batch = await call("yuque_batch_get_docs", { book_id: bookId, ids: docs.map((d) => d.id) });
  // 真实结构：{ total, ok, docs: { <docId>: {...} } }，不是顶层直接挂 docId 键
  const batchVal = payload(batch);
  const batchDocs = batchVal?.docs && typeof batchVal.docs === "object" ? batchVal.docs : null;
  const batchOk = !batch.isError && !!batchDocs && docs.every((d) => batchDocs[d.id] || batchDocs[String(Number(d.id))]);
  add("batch_get_docs 返回 3 条且按 docId 挂载", batchOk, "total=" + (batchVal?.total ?? "-") + " docs=" + Object.keys(batchDocs ?? {}).length);

  const versions = await call("yuque_get_doc_versions", { doc_id: docs[0].id });
  const vArr = Array.isArray(payload(versions)) ? payload(versions) : (payload(versions)?.data ?? []);
  add("get_doc_versions 至少有 1 版", !versions.isError && vArr.length >= 1, "versions=" + vArr.length);

  // ── 3. 导出与复制 ──
  const exportDir = resolve(OUT, "export");
  const exported = await call("yuque_export_doc", { id: docs[0].id, book_id: bookId, output_dir: exportDir });
  const expPath = pick(payload(exported), "file") ?? pick(payload(exported), "path");
  const expOk = !exported.isError && expPath && existsSync(expPath) && statSync(expPath).size > 0;
  add("export_doc 落盘且非空", expOk, expPath ? expPath + " (" + statSync(expPath).size + "B)" : exported.text.slice(0, 120));
  const hashFile = () => expPath && existsSync(expPath) ? createHash("sha256").update(readFileSync(expPath)).digest("hex") : "";
  const exportHash = hashFile();
  const exportAgain = await call("yuque_export_doc", { id: docs[0].id, book_id: bookId, output_dir: exportDir });
  add("export_doc 防覆盖且原文件 hash 不变", expOk && exportAgain.isError && !!exportHash && hashFile() === exportHash,
    `first=${exportHash.slice(0, 12)} second_isError=${exportAgain.isError} detail=${exportAgain.text.slice(0, 100)}`);

  const repoExportDir = resolve(OUT, "export-repo-" + MARK);
  const repoExported = await call("yuque_export_repo", { book_id: bookId, output_dir: repoExportDir, download_images: false });
  const repoSummary = pick(payload(repoExported), "summary");
  add("export_repo 整库导出到唯一目录", !repoExported.isError && repoSummary?.total_docs >= 3 && repoSummary?.ok === repoSummary?.total_docs && repoSummary?.error === 0,
    JSON.stringify(repoSummary ?? repoExported.text.slice(0, 120)));

  const directCopy = await call("yuque_copy_repo", {
    target_book_id: bookId,
    documents: [{ title: "COPY-DIRECT-" + MARK, body: MARK + "-COPY-DIRECT", format: "markdown", paths: ["COPY-DIRECT"] }],
  });
  add("copy_repo 接受直接对象 documents", !directCopy.isError && pick(payload(directCopy), "total_copies") === 1 && pick(payload(directCopy), "total_failed") === 0,
    directCopy.text.slice(0, 160));
  const legacyDocuments = JSON.stringify([{ title: "COPY-LEGACY-" + MARK, body: MARK + "-COPY-LEGACY", format: "markdown", paths: ["COPY-LEGACY"] }]);
  const legacyCopy = await call("yuque_copy_repo", { target_book_id: bookId, documents: legacyDocuments });
  add("copy_repo 接受旧 JSON 字符串 documents", !legacyCopy.isError && pick(payload(legacyCopy), "total_copies") === 1 && pick(payload(legacyCopy), "total_failed") === 0,
    legacyCopy.text.slice(0, 160));

  const imported = await call("yuque_import_url", { book_id: bookId, url: "https://www.yuque.com/", paths: ["IMPORT-URL"], title: "IMPORT-" + MARK });
  if (imported.isError && (/FETCH_URL_(?:FAILED|ERROR)/.test(imported.text) || /INVALID_PUBLIC_URL.*ENOTFOUND/.test(imported.text))) {
    add("import_url 抓取公网页面并建文档", "skip", "外部页面或 DNS 不可用: " + imported.text.slice(0, 120));
  } else {
    add("import_url 抓取公网页面并建文档", !imported.isError && pick(payload(imported), "success") === 1 && pick(payload(imported), "failed") === 0,
      imported.text.slice(0, 180));
  }

  // paths: [] = 复制到知识库根目录（不建目录、不挂 TOC），结果在 results[0]
  const copied = await call("yuque_copy_doc", {
    target_book_id: bookId, title: "文档D-复制", format: "markdown", paths: [], source_title: "文档A-改",
    body: "# 复制件\n\n" + MARK + "-D",
  });
  const copyVal = payload(copied);
  const copyId = String(copyVal?.results?.[0]?.doc_id ?? copyVal?.doc_id ?? "");
  add("copy_doc 空 paths 复制到库根", !copied.isError && !!copyId && copyId !== "undefined", "doc_id=" + copyId + " toc=" + (copyVal?.toc ?? "-"));

  // ── 4. 目录树 ──
  await call("yuque_update_toc", { book_id: bookId, action: "appendNode", action_mode: "child", type: "TITLE", title: "DIR-A" });
  let toc = await call("yuque_get_toc", { book_id: bookId });
  let nodes = Array.isArray(payload(toc)) ? payload(toc) : (payload(toc)?.data ?? []);
  const dirNode = nodes.find((n) => n.title === "DIR-A");
  add("update_toc 真建出目录节点", !toc.isError && !!dirNode?.uuid, "uuid=" + dirNode?.uuid);

  const docNode = nodes.find((n) => n.type !== "TITLE" && String(n.doc_id) === docs[1].id);
  if (dirNode?.uuid && docNode?.uuid) {
    const mv = await call("yuque_web_move_catalog_node", { book_id: bookId, node_uuid: docNode.uuid, target_book_id: bookId, target_uuid: dirNode.uuid, action: "prependChild", with_children: true });
    toc = await call("yuque_get_toc", { book_id: bookId });
    nodes = Array.isArray(payload(toc)) ? payload(toc) : (payload(toc)?.data ?? []);
    const moved = nodes.find((n) => n.uuid === docNode.uuid);
    add("web_move_catalog_node 回读父节点已变", !mv.isError && moved && String(moved.parent_uuid) === String(dirNode.uuid), "parent=" + moved?.parent_uuid);
  } else {
    add("web_move_catalog_node 回读父节点已变", false, "找不到文档节点或目录节点");
  }

  const docNode3 = nodes.find((n) => n.type !== "TITLE" && String(n.doc_id) === docs[2].id);
  if (dirNode?.uuid && docNode3?.uuid) {
    const bm = await call("yuque_web_batch_move_catalog_nodes", { book_id: bookId, node_uuids: [docNode3.uuid], target_uuid: dirNode.uuid, target_book_id: bookId });
    toc = await call("yuque_get_toc", { book_id: bookId });
    nodes = Array.isArray(payload(toc)) ? payload(toc) : (payload(toc)?.data ?? []);
    const moved3 = nodes.find((n) => n.uuid === docNode3.uuid);
    add("web_batch_move_catalog_nodes 生效", !bm.isError && moved3 && String(moved3.parent_uuid) === String(dirNode.uuid), "parent=" + moved3?.parent_uuid);
  } else {
    add("web_batch_move_catalog_nodes 生效", false, "找不到第 3 篇的节点");
  }

  // ── 5. 搜索 ──
  // 语雀搜索索引异步更新，且连字符分词不稳定；用纯字母数字唯一词在临时库内有界轮询。
  // 先验证搜索端点本身可用，再把新文档未入索引明确报告为 SKIP，避免混淆工具错误与上游时序。
  const generalSearch = await call("yuque_search", { q: "语雀", type: "doc", page: 1 });
  add("search 通用搜索端点可用", !generalSearch.isError && (generalSearch.obj?.meta?.total ?? 0) > 0,
    generalSearch.isError ? generalSearch.text : `total=${generalSearch.obj?.meta?.total ?? 0}`);
  let search = null;
  let searchHits = [];
  for (let attempt = 0; attempt < 7; attempt += 1) {
    if (attempt > 0) await new Promise((resolveWait) => setTimeout(resolveWait, 10000));
    search = await call("yuque_search", { q: SEARCH_TOKEN, type: "doc", scope: login + "/" + bookSlug });
    if (search.isError) break;
    const searchData = search.obj?.data ?? [];
    searchHits = Array.isArray(searchData) ? searchData.filter((item) =>
      docs.some((doc) => String(doc.id) === String(item.doc_id)) && String(item.book_id) === bookId) : [];
    if (searchHits.length > 0) break;
  }
  const searchOk = !search?.isError && searchHits.length > 0;
  add("search 在60秒内命中本次临时文档", search?.isError ? false : searchOk ? true : "skip",
    search?.isError ? search.text : `hits=${searchHits.length} total=${search?.obj?.meta?.total ?? 0} q=${SEARCH_TOKEN}` + (searchOk ? "" : "（上游尚未索引，未判定工具失败）"));

  // ── 6. 小记 ──
  // 当前小记 API 没有删除工具，默认不创建无法由本脚本清理的全局小记。
  if (argv.includes("--allow-note-residue")) {
    const note = await call("yuque_create_note", { body: "# 小记\n\n" + MARK + "-NOTE" });
    const noteId = String(pick(payload(note), "id") ?? "");
    add("create_note（显式允许残留）", !note.isError && !!noteId && noteId !== "undefined", "id=" + noteId);
    if (noteId && noteId !== "undefined") {
      const gn = await call("yuque_get_note", { note_id: noteId });
      add("get_note 读到正文", !gn.isError && gn.text.includes(MARK + "-NOTE"), "len=" + gn.text.length);
      const un = await call("yuque_update_note", { note_id: noteId, body: "# 小记改\n\n" + MARK + "-NOTE2" });
      const gn2 = await call("yuque_get_note", { note_id: noteId });
      add("update_note 生效", !un.isError && gn2.text.includes(MARK + "-NOTE2"), "detail=" + un.text.slice(0, 80));
      const ln = await call("yuque_list_notes", { limit: 20 });
      add("list_notes 能列出", !ln.isError, "len=" + ln.text.length);
    }
  } else {
    add("小记写测试", "skip", "API 无删除能力；如需测试请显式传 --allow-note-residue 并自行清理");
  }

  // ── 7. 附件上传（需要 cookie） ──
  const png = resolve(OUT, "probe.png");
  writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  const up = await call("yuque_upload_attachment", { file_path: png, type: "image" });
  if (isCookieIssue(up)) add("upload_attachment 上传成功", "skip", "缺 cookie/ctoken，跳过");
  else add("upload_attachment 上传成功", !up.isError && /https?:/.test(up.text), up.text.slice(0, 120));

  // ── 8. web 侧（cookie） ──
  const wl = await call("yuque_web_list_docs", { book_id: bookId, limit: 20 });
  if (isCookieIssue(wl)) add("web_list_docs", "skip", "缺 cookie");
  else {
    const wlArr = Array.isArray(payload(wl)) ? payload(wl) : (payload(wl)?.data ?? []);
    add("web_list_docs 与 API 侧条数相符", !wl.isError && wlArr.length >= 3, "count=" + wlArr.length);
  }
  const wd = await call("yuque_web_get_doc", { book_id: bookId, id: docs[0].id });
  if (isCookieIssue(wd)) add("web_get_doc", "skip", "缺 cookie");
  else add("web_get_doc 读到正文", !wd.isError && wd.text.includes(MARK + "-A2"), "len=" + wd.text.length);

  // ── 9. 统计 ──
  const stat = await call("yuque_get_book_statistics", { login, name: slug });
  // 仅明确缺少 statistic scope 才 SKIP；普通 401、500 或错误正文中的 cookie 字样均 FAIL。
  if (stat.isError && /statistic:read|scope_insufficient/i.test(stat.text)) add("get_book_statistics", "skip", "token 缺 statistic:read 权限");
  else add("get_book_statistics 无错", !stat.isError, "len=" + stat.text.length);

  // ── 10. 删除单篇（回收站） ──
  const del = await call("yuque_delete_doc", { book_id: bookId, id: docs[2].id, confirm: "DELETE" });
  const listed2 = await call("yuque_list_docs", { book_id: bookId, offset: 0, limit: 100 });
  const listed2Arr = Array.isArray(payload(listed2)) ? payload(listed2) : (payload(listed2)?.data ?? []);
  add("delete_doc 后回读成功且不再列出", !del.isError && !listed2.isError && !listed2Arr.map((d) => String(d.id)).includes(docs[2].id),
    listed2.isError ? listed2.text : "after=" + listed2Arr.length);
} catch (e) {
  add("脚本中断", false, e?.message ?? String(e));
} finally {
  try { await cleanupLiveRepo(); } catch (e) { add("清理临时库中断", false, e?.message ?? String(e)); }
  const pass = checks.filter((c) => c.ok === true).length;
  const fail = checks.filter((c) => c.ok === false).length;
  const skip = checks.filter((c) => c.ok === "skip").length;
  const report = { when: new Date().toISOString(), mark: MARK, bookId, login, out: OUT, pass, fail, skip, checks };
  writeFileSync(resolve(OUT, "live-e2e-result.json"), JSON.stringify(report, null, 2));
  console.log("\n---- " + pass + " PASS / " + fail + " FAIL / " + skip + " SKIP ----");
  console.log("book_id=" + bookId + "  产物=" + OUT);
  await client.close().catch(() => {});
  process.exit(fail === 0 ? 0 : 1);
}
