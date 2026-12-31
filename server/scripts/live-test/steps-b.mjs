/**
 * live-test/steps-b — E2E 后半段：搜索、小记、附件上传、web 侧、统计、删除单篇
 * 依赖前半段写入的 env.state（bookId/bookSlug/login/docs）。
 */

export async function runStepsB(env) {
  const { call, add, payload, pick, isCookieIssue, isNotFound, MARK, SEARCH_TOKEN, OUT, argv, state } = env;
  const { resolve, writeFileSync } = env.deps;
  const docs = state.docs;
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
    search = await call("yuque_search", { q: SEARCH_TOKEN, type: "doc", scope: state.login + "/" + state.bookSlug });
    if (search.isError) break;
    const searchData = search.obj?.data ?? [];
    searchHits = Array.isArray(searchData) ? searchData.filter((item) =>
      docs.some((doc) => String(doc.id) === String(item.doc_id)) && String(item.book_id) === state.bookId) : [];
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
  const wl = await call("yuque_web_list_docs", { book_id: state.bookId, limit: 20 });
  if (isCookieIssue(wl)) add("web_list_docs", "skip", "缺 cookie");
  else {
    const wlArr = Array.isArray(payload(wl)) ? payload(wl) : (payload(wl)?.data ?? []);
    add("web_list_docs 与 API 侧条数相符", !wl.isError && wlArr.length >= 3, "count=" + wlArr.length);
  }
  const wd = await call("yuque_web_get_doc", { book_id: state.bookId, id: docs[0].id });
  if (isCookieIssue(wd)) add("web_get_doc", "skip", "缺 cookie");
  else add("web_get_doc 读到正文", !wd.isError && wd.text.includes(MARK + "-A2"), "len=" + wd.text.length);

  // ── 9. 统计 ──
  const stat = await call("yuque_get_book_statistics", { login: state.login, name: state.bookSlug });
  // 仅明确缺少 statistic scope 才 SKIP；普通 401、500 或错误正文中的 cookie 字样均 FAIL。
  if (stat.isError && /statistic:read|scope_insufficient/i.test(stat.text)) add("get_book_statistics", "skip", "token 缺 statistic:read 权限");
  else add("get_book_statistics 无错", !stat.isError, "len=" + stat.text.length);

  // ── 10. 删除单篇（回收站） ──
  const del = await call("yuque_delete_doc", { book_id: state.bookId, id: docs[2].id, confirm: "DELETE" });
  const listed2 = await call("yuque_list_docs", { book_id: state.bookId, offset: 0, limit: 100 });
  const listed2Arr = Array.isArray(payload(listed2)) ? payload(listed2) : (payload(listed2)?.data ?? []);
  add("delete_doc 后回读成功且不再列出", !del.isError && !listed2.isError && !listed2Arr.map((d) => String(d.id)).includes(docs[2].id),
    listed2.isError ? listed2.text : "after=" + listed2Arr.length);
}
