import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RESOURCE_MAX_BYTES,
  downloadFile,
  ensureSafeExportDir,
  extractResources,
  writeNewTextFile,
} from "../dist/common/export-common.js";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const sandboxRoot = resolve(scriptDir, "..", "..", "..", "..", "tmp", "yuque-ai-mcp");

async function withTempDir(fn) {
  await mkdir(sandboxRoot, { recursive: true });
  const dir = await mkdtemp(join(sandboxRoot, "test-export-"));
  const previousRoot = process.env.YUQUE_EXPORT_ROOT;
  process.env.YUQUE_EXPORT_ROOT = dir;
  const previousFetch = globalThis.fetch;
  try {
    await fn(dir);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousRoot === undefined) delete process.env.YUQUE_EXPORT_ROOT;
    else process.env.YUQUE_EXPORT_ROOT = previousRoot;
    await rm(dir, { recursive: true, force: true });
  }
}

function mockResponse(body, init = {}) {
  const stream = new ReadableStream({
    start(controller) {
      if (body.length) controller.enqueue(body);
      controller.close();
    },
  });
  return new Response(stream, init);
}

test("资源 URL 去重，且相同 basename/query 不同 URL 不共用路径", async () => {
  await withTempDir(async () => {
    const a = "https://cdn.yuque.com/a/pic.png?x=1";
    const b = "https://cdn.yuque.com/b/pic.png?x=2";
    const resources = extractResources(
      `<img src="${a}"><img src="${a}"><img src="${b}">![](${a})`,
    );
    assert.equal(resources.length, 2);
    assert.equal(new Set(resources.map((r) => r.localPath)).size, 2);
    assert.match(resources[0].localPath, /pic-[a-f0-9]{16}\.png$/);
    assert.deepEqual(extractResources(`<img src="${a}">`), [resources[0]]);
  });
});

test("普通 Markdown 使用 wx，已有文件保持原样并明确报错", async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, "existing.md");
    await writeFile(file, "user-content", "utf8");
    await assert.rejects(writeNewTextFile(file, "new-content"), /拒绝覆盖/);
    assert.equal(await readFile(file, "utf8"), "user-content");
  });
});

test("已有资源内容相同则复用，内容不同则失败且绝不替换", async () => {
  await withTempDir(async (dir) => {
    const url = "https://cdn.yuque.com/pic.png";
    const dest = join(dir, "pic.png");
    globalThis.fetch = async (_url, options) => {
      assert.equal(options.redirect, "manual");
      return mockResponse(Buffer.from("same-content"), { status: 200 });
    };
    await writeFile(dest, "same-content");
    const same = await downloadFile(url, dest);
    assert.equal(same.success, true);
    assert.equal(same.created, false);
    assert.equal(await readFile(dest, "utf8"), "same-content");

    globalThis.fetch = async () => mockResponse(Buffer.from("different"), { status: 200 });
    const different = await downloadFile(url, dest);
    assert.equal(different.success, false);
    assert.match(different.error, /内容不同/);
    assert.equal(await readFile(dest, "utf8"), "same-content");
  });
});

test("下载拒绝重定向且不创建目标文件", async () => {
  await withTempDir(async (dir) => {
    const dest = join(dir, "redirect.png");
    globalThis.fetch = async () => mockResponse(new Uint8Array(), {
      status: 302,
      headers: { location: "http://127.0.0.1/private" },
    });
    const result = await downloadFile("https://cdn.yuque.com/redirect.png", dest);
    assert.equal(result.success, false);
    assert.match(result.error, /拒绝资源重定向/);
    assert.equal(existsSync(dest), false);
  });
});

test("Content-Length 超限立即拒绝且不创建目标文件", async () => {
  await withTempDir(async (dir) => {
    const dest = join(dir, "too-large.png");
    globalThis.fetch = async () => mockResponse(new Uint8Array(), {
      status: 200,
      headers: { "content-length": String(RESOURCE_MAX_BYTES + 1) },
    });
    const result = await downloadFile("https://cdn.yuque.com/too-large.png", dest);
    assert.equal(result.success, false);
    assert.match(result.error, /上限/);
    assert.equal(existsSync(dest), false);
  });
});

test("导出目录通过 junction/symlink 指向根外时 realpath 校验拒绝", async (t) => {
  await withTempDir(async (dir) => {
    const outside = join(dir, "outside");
    const root = join(dir, "root");
    await mkdir(outside);
    await mkdir(root);
    const link = join(root, "escape");
    try {
      await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
    } catch (err) {
      t.skip(`当前平台不能创建目录链接: ${err.message}`);
      return;
    }
    process.env.YUQUE_EXPORT_ROOT = root;
    await assert.rejects(ensureSafeExportDir(link), /真实路径越过/);
  });
});
