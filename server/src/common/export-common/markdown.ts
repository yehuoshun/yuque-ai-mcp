/**
 * export-common/markdown — 导出 Markdown 生成辅助
 *
 * Front Matter、安全文件名、链接转义与简单 HTML → Markdown 转换。
 */

import { unescapeHtml } from "../text-utils.js";

export function formatFrontMatter(doc: {
  title: string;
  slug: string;
  created_at: string;
  updated_at: string;
  word_count: number;
  description?: string;
}): string {
  return [
    "---",
    `title: "${doc.title.replace(/"/g, '\\"')}"`,
    `slug: ${doc.slug}`,
    `created: ${doc.created_at}`,
    `updated: ${doc.updated_at}`,
    `word_count: ${doc.word_count}`,
    ...(doc.description ? [`description: "${doc.description.replace(/"/g, '\\"')}"`] : []),
    "---",
    "",
  ].join("\n");
}

/** 安全文件名：去除非法字符、按 UTF-8 字节截断、去掉结尾点与空格
 *  Linux（ext4/xfs、Docker overlayfs）单个文件名上限是 255 字节，不是 255 个字符：
 *  200 个汉字 = 600 字节，按字符截断在 Linux 上会 ENAMETOOLONG 导致整篇导出失败。
 *  这里按 180 字节截断给 ".md" 和去重后缀留余量，并且不切断代理对/多字节序列。 */
export function sanitizeFilename(name: string): string {
  let out = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim();
  // Windows 不允许结尾的点与空格（Linux 允许），交叉导出时统一去掉
  out = out.replace(/[. ]+$/, "");
  const encoder = new TextEncoder();
  if (encoder.encode(out).length > 180) {
    let bytes = 0;
    let cut = "";
    for (const ch of out) {
      const n = encoder.encode(ch).length;
      if (bytes + n > 180) break;
      bytes += n;
      cut += ch;
    }
    out = cut;
  }
  return out || "untitled";
}

/** 把相对路径包成 Markdown 链接目标。文件名里的空格、圆括号会让裸 `](path)` 被渲染器
 *  提前截断（如 `日记(恢复).md`），CommonMark 的尖括号目标 `<...>` 允许这些字符原样出现；
 *  普通路径保持裸写，输出不产生无谓噪音。 */
export function mdLinkTarget(path: string): string {
  return /[\s()]/.test(path) ? `<${path}>` : path;
}

/** Markdown 链接文本转义：`[` `]` 防嵌套链接、`|` 防表格断列、`\` 防转义符注入 */
export function mdLinkText(text: string): string {
  return text.replace(/([\\[\]|])/g, "\\$1");
}

/** 简单 HTML → Markdown 转换 */
export function htmlToMarkdown(html: string): string {
  let md = html;

  md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, (_, c) => `\n# ${stripHtml(c)}\n`);
  md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, (_, c) => `\n## ${stripHtml(c)}\n`);
  md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, (_, c) => `\n### ${stripHtml(c)}\n`);
  md = md.replace(/<h4[^>]*>(.*?)<\/h4>/gi, (_, c) => `\n#### ${stripHtml(c)}\n`);
  md = md.replace(/<h5[^>]*>(.*?)<\/h5>/gi, (_, c) => `\n##### ${stripHtml(c)}\n`);
  md = md.replace(/<h6[^>]*>(.*?)<\/h6>/gi, (_, c) => `\n###### ${stripHtml(c)}\n`);

  md = md.replace(/<(strong|b)[^>]*>(.*?)<\/(strong|b)>/gi, "**$2**");
  md = md.replace(/<(em|i)[^>]*>(.*?)<\/(em|i)>/gi, "*$2*");

  md = md.replace(/<a[^>]+href="([^"]*)"[^>]*>(.*?)<\/a>/gi, "[$2]($1)");
  md = md.replace(/<img[^>]+src="([^"]*)"[^>]*\/?>/gi, "![]($1)");

  md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, (_, c) => `\n${stripHtml(c)}\n`);
  md = md.replace(/<br\s*\/?>/gi, "\n");
  md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, (_, c) => `- ${stripHtml(c)}`);

  md = md.replace(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gi, (_, c) => `\n\`\`\`\n${unescapeHtml(c)}\n\`\`\`\n`);
  md = md.replace(/<code[^>]*>(.*?)<\/code>/gi, "`$1`");

  md = md.replace(/<(del|s|strike)[^>]*>(.*?)<\/(del|s|strike)>/gi, "~~$2~~");
  md = md.replace(/<hr\s*\/?>/gi, "\n---\n");

  md = md.replace(/<[^>]+>/g, "");
  md = unescapeHtml(md);
  md = md.replace(/\n{3,}/g, "\n\n");

  return md.trim();
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

export { unescapeHtml } from "../text-utils.js";
