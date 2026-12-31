/**
 * live-test/steps-a — E2E 前半段：连通性、建临时库、文档 CRUD、导出与复制、目录树
 * 共享可变状态（bookId/bookSlug/login/docs）经 env.state 传递给后半段与清理逻辑。
 */

export async function runStepsA(env) {
  const { call, add, payload, pick, arrayPayload, MARK, SEARCH_TOKEN, OUT, state } = env;
  const { resolve, existsSync, statSync, createHash, readFileSync } = env.deps;
  // ── 0. 连通性 ──
  const hello = await call("yuque_hello");
  add("hello 连通", !hello.isError && hello.text.length > 0, hello.text.slice(0, 80));

  const me = await call("yuque_get_user");
  state.login = pick(payload(me), "login");
  add("get_user 拿到账号", !me.isError && !!state.login, "login=" + state.login + (me.isError ? " error=" + me.text.slice(0, 160) : ""));
  if (me.isError || !state.login) throw new Error("获取当前用户失败，未创建任何知识库: " + me.text.slice(0, 200));

  // ── 1. 建临时知识库 ──
  const slug = state.bookSlug = "mcp-live-" + Date.now().toString().slice(-8);
  const created = await call("yuque_create_repo", {
    login: state.login, name: "MCP 真机测试 " + MARK, slug: state.bookSlug, public: 0,
    description: "临时测试库（live-test.mjs 自动创建）",
  });
  state.bookId = String(pick(payload(created), "id") ?? "");
  add("create_repo 建库", !created.isError && !!state.bookId && state.bookId !== "undefined", "book_id=" + state.bookId + " slug=" + state.bookSlug);
  if (!state.bookId || state.bookId === "undefined") throw new Error("建库失败，后续无法继续: " + created.text.slice(0, 200));

  const got = await call("yuque_get_repo", { book_id: state.bookId });
  add("get_repo 与建库一致", !got.isError && String(pick(payload(got), "id")) === state.bookId, "slug=" + pick(payload(got), "slug"));

  const upd = await call("yuque_update_repo", { book_id: state.bookId, description: "description-updated-" + MARK });
  const after = await call("yuque_get_repo", { book_id: state.bookId });
  add("update_repo 描述已生效", !upd.isError && String(pick(payload(after), "description") ?? "").includes(MARK), "desc=" + String(pick(payload(after), "description")).slice(0, 60));

  // ── 2. 文档 CRUD ──
  const docs = (state.docs = []);
  for (const t of ["A", "B", "C"]) {
    const d = await call("yuque_create_doc", { book_id: state.bookId, title: "文档" + t, slug: "doc-" + t.toLowerCase(), format: "markdown", body: "# 文档" + t + "\n\n" + MARK + "-" + t + " " + SEARCH_TOKEN });
    docs.push({ id: String(pick(payload(d), "id") ?? ""), title: "文档" + t, slug: "doc-" + t.toLowerCase() });
  }
  add("create_doc ×3", docs.every((d) => d.id && d.id !== "undefined"), docs.map((d) => d.title + "=" + d.id).join(" "));

  const one = await call("yuque_get_doc", { id: docs[0].id, book_id: state.bookId });
  add("get_doc 读到正文", !one.isError && one.text.includes(MARK + "-A"), "len=" + one.text.length);

  const updDoc = await call("yuque_update_doc", { book_id: state.bookId, id: docs[0].id, title: "文档A-改", body: "# 改过\n\n" + MARK + "-A2" });
  const reOne = await call("yuque_get_doc", { id: docs[0].id, book_id: state.bookId });
  add("update_doc 标题与正文都变了", !updDoc.isError && reOne.text.includes(MARK + "-A2") && reOne.text.includes("文档A-改"), "ok=" + !updDoc.isError);

  const listed = await call("yuque_list_docs", { book_id: state.bookId, offset: 0, limit: 100 });
  const listedArr = Array.isArray(payload(listed)) ? payload(listed) : (payload(listed)?.data ?? []);
  const listedIds = listedArr.map((d) => String(d.id));
  add("list_docs 含这 3 篇", !listed.isError && docs.every((d) => listedIds.includes(d.id)), "returned=" + listedArr.length);

  const batch = await call("yuque_batch_get_docs", { book_id: state.bookId, ids: docs.map((d) => d.id) });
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
  const exported = await call("yuque_export_doc", { id: docs[0].id, book_id: state.bookId, output_dir: exportDir });
  const expPath = pick(payload(exported), "file") ?? pick(payload(exported), "path");
  const expOk = !exported.isError && expPath && existsSync(expPath) && statSync(expPath).size > 0;
  add("export_doc 落盘且非空", expOk, expPath ? expPath + " (" + statSync(expPath).size + "B)" : exported.text.slice(0, 120));
  const hashFile = () => expPath && existsSync(expPath) ? createHash("sha256").update(readFileSync(expPath)).digest("hex") : "";
  const exportHash = hashFile();
  const exportAgain = await call("yuque_export_doc", { id: docs[0].id, book_id: state.bookId, output_dir: exportDir });
  add("export_doc 防覆盖且原文件 hash 不变", expOk && exportAgain.isError && !!exportHash && hashFile() === exportHash,
    `first=${exportHash.slice(0, 12)} second_isError=${exportAgain.isError} detail=${exportAgain.text.slice(0, 100)}`);

  const repoExportDir = resolve(OUT, "export-repo-" + MARK);
  const repoExported = await call("yuque_export_repo", { book_id: state.bookId, output_dir: repoExportDir, download_images: false });
  const repoSummary = pick(payload(repoExported), "summary");
  add("export_repo 整库导出到唯一目录", !repoExported.isError && repoSummary?.total_docs >= 3 && repoSummary?.ok === repoSummary?.total_docs && repoSummary?.error === 0,
    JSON.stringify(repoSummary ?? repoExported.text.slice(0, 120)));

  const directCopy = await call("yuque_copy_repo", {
    target_book_id: state.bookId,
    documents: [{ title: "COPY-DIRECT-" + MARK, body: MARK + "-COPY-DIRECT", format: "markdown", paths: ["COPY-DIRECT"] }],
  });
  add("copy_repo 接受直接对象 documents", !directCopy.isError && pick(payload(directCopy), "total_copies") === 1 && pick(payload(directCopy), "total_failed") === 0,
    directCopy.text.slice(0, 160));
  const legacyDocuments = JSON.stringify([{ title: "COPY-LEGACY-" + MARK, body: MARK + "-COPY-LEGACY", format: "markdown", paths: ["COPY-LEGACY"] }]);
  const legacyCopy = await call("yuque_copy_repo", { target_book_id: state.bookId, documents: legacyDocuments });
  add("copy_repo 接受旧 JSON 字符串 documents", !legacyCopy.isError && pick(payload(legacyCopy), "total_copies") === 1 && pick(payload(legacyCopy), "total_failed") === 0,
    legacyCopy.text.slice(0, 160));

  const imported = await call("yuque_import_url", { book_id: state.bookId, url: "https://www.yuque.com/", paths: ["IMPORT-URL"], title: "IMPORT-" + MARK });
  if (imported.isError && (/FETCH_URL_(?:FAILED|ERROR)/.test(imported.text) || /INVALID_PUBLIC_URL.*ENOTFOUND/.test(imported.text))) {
    add("import_url 抓取公网页面并建文档", "skip", "外部页面或 DNS 不可用: " + imported.text.slice(0, 120));
  } else {
    add("import_url 抓取公网页面并建文档", !imported.isError && pick(payload(imported), "success") === 1 && pick(payload(imported), "failed") === 0,
      imported.text.slice(0, 180));
  }

  // paths: [] = 复制到知识库根目录（不建目录、不挂 TOC），结果在 results[0]
  const copied = await call("yuque_copy_doc", {
    target_book_id: state.bookId, title: "文档D-复制", format: "markdown", paths: [], source_title: "文档A-改",
    body: "# 复制件\n\n" + MARK + "-D",
  });
  const copyVal = payload(copied);
  const copyId = String(copyVal?.results?.[0]?.doc_id ?? copyVal?.doc_id ?? "");
  add("copy_doc 空 paths 复制到库根", !copied.isError && !!copyId && copyId !== "undefined", "doc_id=" + copyId + " toc=" + (copyVal?.toc ?? "-"));

  // ── 4. 目录树 ──
  await call("yuque_update_toc", { book_id: state.bookId, action: "appendNode", action_mode: "child", type: "TITLE", title: "DIR-A" });
  let toc = await call("yuque_get_toc", { book_id: state.bookId });
  let nodes = Array.isArray(payload(toc)) ? payload(toc) : (payload(toc)?.data ?? []);
  const dirNode = nodes.find((n) => n.title === "DIR-A");
  add("update_toc 真建出目录节点", !toc.isError && !!dirNode?.uuid, "uuid=" + dirNode?.uuid);

  const docNode = nodes.find((n) => n.type !== "TITLE" && String(n.doc_id) === docs[1].id);
  if (dirNode?.uuid && docNode?.uuid) {
    const mv = await call("yuque_web_move_catalog_node", { book_id: state.bookId, node_uuid: docNode.uuid, target_book_id: state.bookId, target_uuid: dirNode.uuid, action: "prependChild", with_children: true });
    toc = await call("yuque_get_toc", { book_id: state.bookId });
    nodes = Array.isArray(payload(toc)) ? payload(toc) : (payload(toc)?.data ?? []);
    const moved = nodes.find((n) => n.uuid === docNode.uuid);
    add("web_move_catalog_node 回读父节点已变", !mv.isError && moved && String(moved.parent_uuid) === String(dirNode.uuid), "parent=" + moved?.parent_uuid);
  } else {
    add("web_move_catalog_node 回读父节点已变", false, "找不到文档节点或目录节点");
  }

  const docNode3 = nodes.find((n) => n.type !== "TITLE" && String(n.doc_id) === docs[2].id);
  if (dirNode?.uuid && docNode3?.uuid) {
    const bm = await call("yuque_web_batch_move_catalog_nodes", { book_id: state.bookId, node_uuids: [docNode3.uuid], target_uuid: dirNode.uuid, target_book_id: state.bookId });
    toc = await call("yuque_get_toc", { book_id: state.bookId });
    nodes = Array.isArray(payload(toc)) ? payload(toc) : (payload(toc)?.data ?? []);
    const moved3 = nodes.find((n) => n.uuid === docNode3.uuid);
    add("web_batch_move_catalog_nodes 生效", !bm.isError && moved3 && String(moved3.parent_uuid) === String(dirNode.uuid), "parent=" + moved3?.parent_uuid);
  } else {
    add("web_batch_move_catalog_nodes 生效", false, "找不到第 3 篇的节点");
  }

}
