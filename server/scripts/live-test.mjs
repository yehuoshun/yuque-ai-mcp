#!/usr/bin/env node
/**
 * 真机 E2E：连真实语雀，新建一个临时知识库，按主链路把工具跑一遍，逐项断言，最后汇总。
 *
 * 与 scripts/smoke-http.mjs 的分工：smoke 只证明进程能起、握手能通，不碰业务；
 * 这个脚本要证明「工具真的能在真账号上把知识库建出来、文档写进去、目录挪动、搜索命中、附件传上去」。
 * 实现拆分在同目录 live-test/（lib 环境与清理 + steps-a 前半段 + steps-b 后半段）。
 *
 * 用法：
 *   YUQUE_LIVE_CONFIG=/path/to/config.json node scripts/live-test.mjs [--keep-repo] [--out DIR]
 *   --keep-repo  显式保留临时知识库（默认删除；清理失败会 FAIL，删库不可逆）
 *   --allow-note-residue  额外创建/更新小记；API 无删除能力，测试后需自行在 UI 清理（默认跳过）
 * 产物默认在工作区根 tmp/yuque-ai-mcp/live-e2e-<时间戳>，不落仓库内，防止真机产物被误提交；--out 可覆盖。
 * 前置：dist 已构建（npm run build）；config 里要有 token，web 类检查需要 cookie/ctoken。
 * 退出码：0 = 全过（或仅 SKIP）；1 = 有 FAIL。
 */
import { createEnv } from "./live-test/lib.mjs";
import { runStepsA } from "./live-test/steps-a.mjs";
import { runStepsB } from "./live-test/steps-b.mjs";

const env = await createEnv();
try {
  await runStepsA(env);
  await runStepsB(env);
} catch (e) {
  env.add("脚本中断", false, e?.message ?? String(e));
} finally {
  await env.finalize();
}
