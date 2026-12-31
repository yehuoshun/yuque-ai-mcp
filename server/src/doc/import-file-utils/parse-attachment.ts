/**
 * doc/import-file-utils/parse-attachment — 附件内容解析（docx/xlsx/pptx/pdf）
 *
 * 当前简化实现：提取文本内容。后续可集成专门的解析库。
 */

import { execFileSync } from "node:child_process";
import { basename } from "node:path";

/** Windows 下只有 python（没有 python3 命令）；探测一次并缓存，两者都找不到时返回 python3 让上层 catch 记录真实错误。 */
let _pythonBin: string | null = null;
function pythonBin(): string {
  if (_pythonBin !== null) return _pythonBin;
  for (const cand of ["python3", "python"]) {
    try {
      execFileSync(cand, ["--version"], { stdio: "ignore", timeout: 5000 });
      _pythonBin = cand;
      return cand;
    } catch { /* 试下一个 */ }
  }
  _pythonBin = "python3"; // 保持旧行为：让 execFileSync 抛真实错误
  return _pythonBin;
}

const EMBEDDABLE_EXTS = new Set([".docx", ".xlsx", ".pptx", ".pdf"]);

export function isEmbeddable(ext: string): boolean {
  return EMBEDDABLE_EXTS.has(ext.toLowerCase());
}

/**
 * 解析附件内容为 Markdown
 */
export function parseAttachmentContent(filePath: string, ext: string): string {
  const fileName = basename(filePath);

  // PDF: 尝试用 pdftotext
  if (ext === ".pdf") {
    try {
      // execFileSync + 参数数组：不经 shell，filePath 里的引号、分号、$( ) 都不会变成命令
      const text = execFileSync("pdftotext", ["-layout", filePath, "-"], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
      });
      if (text.trim()) return text.trim();
    } catch {
      // pdftotext 不可用，降级
    }
  }

  // docx: 尝试用 pandoc
  if (ext === ".docx") {
    try {
      const text = execFileSync("pandoc", [filePath, "-t", "markdown", "--wrap=none"], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (text.trim()) return text.trim();
    } catch {
      // pandoc 不可用，降级
    }
  }

  // xlsx: 尝试用 python 解析
  if (ext === ".xlsx") {
    try {
      const script = `
import openpyxl, sys
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
for name in wb.sheetnames:
    ws = wb[name]
    print(f"## {name}")
    for row in ws.iter_rows(values_only=True):
        print(" | ".join(str(c) if c is not None else "" for c in row))
`;
      // 路径通过 argv 传入（sys.argv[1]），脚本内不再有任何字符串插值
      // PYTHONIOENCODING：Windows 下 Python 管道 stdout 默认跟随系统编码（GBK），中文输出会被按 UTF-8 解成乱码
      const text = execFileSync(pythonBin(), ["-c", script, filePath], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      });
      if (text.trim()) return text.trim();
    } catch {
      // 解析失败，降级
    }
  }

  // pptx: 尝试用 python-pptx
  if (ext === ".pptx") {
    try {
      const script = `
import sys
from pptx import Presentation
prs = Presentation(sys.argv[1])
for i, slide in enumerate(prs.slides, 1):
    print(f"## 幻灯片 {i}")
    for shape in slide.shapes:
        if shape.has_text_frame:
            for para in shape.text_frame.paragraphs:
                text = para.text.strip()
                if text:
                    print(text)
        if shape.has_table:
            table = shape.table
            for row in table.rows:
                print(" | ".join(cell.text for cell in row.cells))
`;
      // 路径通过 argv 传入（sys.argv[1]），脚本内不再有任何字符串插值
      const text = execFileSync(pythonBin(), ["-c", script, filePath], {
        encoding: "utf-8",
        timeout: 30_000,
        maxBuffer: 10 * 1024 * 1024,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      });
      if (text.trim()) return text.trim();
    } catch {
      // 解析失败，降级
    }
  }

  // 通用降级：pandoc
  try {
    const text = execFileSync("pandoc", [filePath, "-t", "markdown", "--wrap=none"], {
      encoding: "utf-8",
      timeout: 30_000,
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (text.trim()) return text.trim();
  } catch {
    // 所有解析器都不可用
  }

  return `*（无法解析 ${fileName} 的内容，请手动查看附件）*`;
}
