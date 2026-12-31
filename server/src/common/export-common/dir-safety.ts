/**
 * export-common/dir-safety — 导出目录围栏
 *
 * 解析并校验导出目录必须落在 YUQUE_EXPORT_ROOT（默认进程 cwd）之内，
 * mkdir 后复验真实路径防 symlink 逃逸；普通文件独占创建不覆盖。
 *
 * 三个导出工具（export_repo / export_doc / export_resources）共用，
 * 避免「只给 export_repo 加了围栏、另外两个仍可写任意绝对路径」的绕过面。
 */

import { realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

function isPathInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function resolveExportDir(rawOutputDir: string): { dir: string; error?: string } {
  const root = resolve(process.env.YUQUE_EXPORT_ROOT || process.cwd());
  // 根目录本身是文件系统根时，围栏等于失效（任何绝对路径都在它之下），直接拒绝
  if (root === resolve(root, sep)) {
    return { dir: root, error: "YUQUE_EXPORT_ROOT 不能是文件系统根目录，请指定一个具体的导出根（如 D:/yuque-export 或 /data/yuque）" };
  }
  const dir = resolve(root, rawOutputDir);
  if (!isPathInside(root, dir)) {
    return { dir, error: `output_dir 必须位于 ${root} 之内（可设置 YUQUE_EXPORT_ROOT 放宽）: ${dir}` };
  }
  return { dir };
}

/**
 * mkdir 之后再次校验真实路径，阻止导出根内的 symlink / junction 把写入引向根外。
 * 返回 outputDir 的真实路径；同时逐级检查到根目录之间的现存父目录。
 */
export async function ensureSafeExportDir(outputDir: string): Promise<string> {
  const rootGuard = resolveExportDir(".");
  if (rootGuard.error) throw new Error(rootGuard.error);
  const [realRoot, realOutput] = await Promise.all([realpath(rootGuard.dir), realpath(outputDir)]);
  if (!isPathInside(realRoot, realOutput)) {
    throw new Error(`导出目录的真实路径越过 YUQUE_EXPORT_ROOT: ${realOutput}`);
  }
  let parent = dirname(realOutput);
  while (parent !== realRoot && isPathInside(realRoot, parent)) {
    const checkedParent = await realpath(parent);
    if (!isPathInside(realRoot, checkedParent)) {
      throw new Error(`导出父目录的真实路径越过 YUQUE_EXPORT_ROOT: ${checkedParent}`);
    }
    parent = dirname(checkedParent);
  }
  return realOutput;
}

/** 普通文档独占创建：既有用户文件（包括符号链接）一律不覆盖。 */
export async function writeNewTextFile(filePath: string, content: string): Promise<void> {
  try {
    await writeFile(filePath, content, { encoding: "utf-8", flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`文件已存在，拒绝覆盖: ${filePath}`);
    }
    throw err;
  }
}
