#!/usr/bin/env node
/** 请求层与批量复制的离线回归；仅使用 loopback mock，不读取真实配置。 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tempParent = resolve(here, "../../../../tmp/yuque-ai-mcp");
await mkdir(tempParent, { recursive: true });
const out = await mkdtemp(resolve(tempParent, "offline-safety-"));
const observed = { post429: 0, redirectedAuth: 0, importedLocal: 0, createdDocs: [] };
let createdDocId = 100;

const server = createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/repos/429/docs") {
    observed.post429++;
    res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "0" });
    res.end(JSON.stringify({ message: "limited" }));
    return;
  }
  if (req.url?.startsWith("/repos/123/toc") && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ uuid: "dir-1", title: "Batch", type: "TITLE", parent_uuid: null }] }));
    return;
  }
  if (req.url === "/repos/123/toc" && req.method === "PUT") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [] }));
    return;
  }
  if (req.url === "/repos/123/docs" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    observed.createdDocs.push(JSON.parse(body));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: { id: ++createdDocId, slug: `mock-${createdDocId}` } }));
    return;
  }
  if (req.url === "/redirect") {
    res.writeHead(302, { Location: targetUrl });
    res.end();
    return;
  }
  if (req.url === "/ssrf-target") {
    observed.importedLocal++;
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<title>must not fetch</title>");
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ message: "not found" }));
});
const target = createServer((req, res) => {
  if (req.headers["x-auth-token"]) observed.redirectedAuth++;
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ data: null }));
});
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
await new Promise(resolveListen => target.listen(0, "127.0.0.1", resolveListen));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const targetUrl = `http://127.0.0.1:${target.address().port}/received`;
const configPath = resolve(out, "mock-config.json");
await writeFile(configPath, JSON.stringify({ token: "mock-offline-token", api_base: baseUrl, cookie: "mock-cookie", ctoken: "mock-ctoken" }));
process.argv.push("--config", configPath);

try {
  const { apiPost } = await import("../dist/common/api-client.js");
  const { repoCopy } = await import("../dist/repo/copy-repo.js");
  const { docImportUrl } = await import("../dist/doc/import-url.js");

  const limited = await apiPost("/repos/429/docs", { title: "mock" }, "offline 429");
  assert.equal(limited.isError, true);
  assert.equal(observed.post429, 1, "429 后不得重放非幂等写请求");

  const redirected = await apiPost("/redirect", { title: "mock" }, "offline redirect");
  assert.equal(redirected.isError, true);
  assert.equal(observed.redirectedAuth, 0, "重定向不得泄漏 X-Auth-Token");

  const documents = [{ title: "对象数组", body: "# mock", format: "markdown", paths: ["Batch"] }];
  const direct = await repoCopy.handler({ target_book_id: "123", documents });
  assert.equal(direct.isError, undefined, direct.content[0].text);
  assert.equal(JSON.parse(direct.content[0].text).total_copies, 1);
  const legacy = await repoCopy.handler({ target_book_id: "123", documents: JSON.stringify(documents) });
  assert.equal(legacy.isError, undefined, legacy.content[0].text);
  assert.equal(JSON.parse(legacy.content[0].text).total_copies, 1);
  assert.equal(observed.createdDocs.length, 2);
  const malformed = await repoCopy.handler({ target_book_id: "123", documents: [{ title: "missing paths" }] });
  assert.equal(malformed.isError, true);
  assert.equal(observed.createdDocs.length, 2, "非法文档不得产生写请求");

  const ssrf = await docImportUrl.handler({ book_id: "123", url: `${baseUrl}/ssrf-target`, paths: ["Batch"] });
  assert.equal(ssrf.isError, true);
  assert.equal(observed.importedLocal, 0, "loopback URL 必须在 DNS/fetch 前被拒绝");
  console.log("PASS 写请求429不重放 / 重定向不泄漏认证 / copy_repo对象及旧JSON / SSRF拒绝");
} finally {
  await new Promise(resolveClose => server.close(resolveClose));
  await new Promise(resolveClose => target.close(resolveClose));
  await rm(out, { recursive: true, force: true });
}
