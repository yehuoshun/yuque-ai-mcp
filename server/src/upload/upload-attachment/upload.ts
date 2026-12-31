/**
 * upload/upload-attachment/upload — 流式 multipart 上传实现
 *
 * 零依赖流式 multipart（header + 文件流 + footer，避免大文件全量读内存），
 * 上传不沿用 fetchWithRetry：流式 body 重试会消费已读的流，重试由外层 loop 控制。
 * 含语雀官方附件格式白名单与扩展名预检。
 */

import { createReadStream } from "fs";
import { Readable } from "stream";
import { USER_AGENT } from "../../common/api-client.js";

/** 上传专用超时：25 分钟（默认 REQUEST_TIMEOUT 仅 30s，大文件必撞；mcporter 侧还要配合 --timeout） */
const UPLOAD_TIMEOUT_MS = 1_500_000;

export const LIMITS: Record<string, { max: number; label: string }> = {
  image: { max: 50, label: "50MB" },
  attachment: { max: 2048, label: "2GB" },
  video: { max: 2048, label: "2GB" },
};

/**
 * 语雀官方《支持插入的附件格式》白名单
 * 文档: https://www.yuque.com/yuque/gpvawt/ca13hg
 * - 基础格式：所有用户可用
 * - 会员额外格式：会员可用（zip/mp4/rar/7z 等）
 * - 压缩包家族：zip/gz/rar/7z/tar 单独放行 —— 官方文档未完整覆盖（gz/tar 不在清单），
 *   但实测语雀对压缩包是放行的（zip/gz 均上传成功），避免文档滞后误伤
 */
const BASE_EXTENSIONS = [
  "png", "jpeg", "svg", "pdf", "jpg", "gif", "webp", "docx", "xlsx", "pptx",
  "sketch", "doc", "rp", "xls", "xmind", "txt", "psd", "mp3", "sql", "ppt",
  "js", "key", "md", "css", "json", "java", "xml", "csv", "py", "yaml",
  "bmp", "sh", "wav", "xlsm", "numbers", "mmap", "yml", "markdown", "pages",
  "log", "ipynb", "jmx", "php", "ts", "bat", "m", "c", "go", "r", "cpp",
  "h", "mindnode", "keynote", "heif", "heic",
];
const MEMBER_EXTENSIONS = [
  "zip", "mp4", "rar", "html", "7z", "ai", "tif", "mov", "m4a", "rplib",
  "wmv", "avi", "xd", "flv", "chm", "mm", "graffle", "tiff", "wps", "rtf",
  "aac", "dart", "jsp", "xltx", "cs", "dotx", "pl", "potx", "reg", "tsx",
  "proto", "sgml", "cpt", "ass", "patch", "xlt", "xsd", "jsx", "ps1", "lua",
  "pas", "htm", "tex", "config", "cmake", "rb", "cmd", "scss", "less", "xhtml",
  "ppsx", "shtml", "cc", "coffee", "groovy", "rmvb", "d", "opml", "scala",
  "svn-base", "hpp", "rdf", "p", "wsdl", "bash", "el", "tpl", "diff", "asp",
  "asc", "inf", "dot", "ddl", "cls", "tmpl", "lst", "ahk", "asm", "make",
  "pm", "vi", "vim", "s", "abap", "tld", "bib", "script", "pot", "pps",
  "wpt", "asf", "m3u8", "mpg", "rm", "ada", "adp", "as", "as3", "ascx",
  "awk", "bash_login", "bash_logout", "bash_profile", "bashrc", "bsh", "build",
  "builder", "c++", "capfile", "cfc", "cfm", "cfml", "cl", "clj", "cpy",
  "cshtml", "cson", "csproj", "ctp", "cxx", "di", "disco", "dml", "dtd",
  "dtml", "emakefile", "erb", "erl", "f", "f90", "f95", "fs", "fsi",
  "fsscript", "fsx", "gemfile", "gemspec", "gitconfig", "gvy", "h++", "haml",
  "handlebars", "hbs", "hcp", "hh", "hrl", "hs", "htc", "hxx", "idl", "iim",
  "inc", "inl", "ipp", "irbrc", "jade", "jav", "l", "lhs", "lisp", "ltx",
  "mak", "makefile", "manifest", "markdn", "master", "mdown", "mkdn", "ml",
  "mli", "mll", "mly", "mud", "nfo", "osascript", "perl", "php2", "php3",
  "php4", "php5", "phtml", "plx", "pod", "pp", "profile", "ps1xml", "psd1",
  "psm1", "pss", "pt", "pug", "pyw", "rake", "rbx", "rc", "re", "rest",
  "resw", "resx", "rhtml", "rjs", "rprofile", "rpy", "rs", "rss", "rst",
  "ruby", "rxml", "sass", "scm", "sconscript", "sconstruct", "sml", "sty",
  "swift", "tcl", "textile", "tli", "vb", "vmg", "webpart", "wsp", "xoml",
  "xslt", "yaws", "zsh", "qt", "flac", "dat", "mkv", "swf", "m4v", "webm",
  "mpeg", "mts", "3gp", "f4v", "dv", "m2t", "mj2", "mjpeg", "mpe", "ogg",
  "vob",
];
const ARCHIVE_EXTENSIONS = ["zip", "gz", "rar", "7z", "tar"];
const ALLOWED_EXTENSIONS = new Set([
  ...BASE_EXTENSIONS,
  ...MEMBER_EXTENSIONS,
  ...ARCHIVE_EXTENSIONS,
]);

/** 扩展名预检：返回不支持的扩展名（无扩展名/白名单内返回 null） */
export function checkExtension(fileName: string): string | null {
  const idx = fileName.lastIndexOf(".");
  if (idx < 0 || idx === fileName.length - 1) return null;
  const ext = fileName.slice(idx + 1).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext) ? null : ext;
}

export async function doUpload(
  filePath: string,
  fileName: string,
  type: string,
  userId: string,
  cookie: string,
  ctoken: string,
): Promise<{ ok: boolean; result: Record<string, unknown> }> {
  // 流式 multipart（零依赖）：header + 文件流 + footer，避免大文件全量读内存（OOM 风险）
  const boundary = `----yuque-mcp-${Date.now().toString(36)}`;
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName.replace(/"/g, '\\"').replace(/[\r\n]/g, '')}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    "utf8",
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  // 注意：不能用 Readable.from([header, stream, footer]) —— 数组元素会被当数据块推入，
  // ReadStream 不是合法 chunk；必须 async generator + yield*（流式迭代）
  async function* buildBody() {
    yield header;
    yield* createReadStream(filePath);
    yield footer;
  }
  const body = Readable.from(buildBody());

  const url = `https://www.yuque.com/api/upload/attach?attachable_type=User&attachable_id=${encodeURIComponent(userId)}&type=${encodeURIComponent(type)}&ctoken=${encodeURIComponent(ctoken)}`;

  // 上传不沿用 fetchWithRetry：流式 body 重试会消费已读的流；重试由外层 loop 控制（每次新建流）
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Cookie: cookie,
        "x-csrf-token": ctoken,
        Referer: "https://www.yuque.com/",
        Origin: "https://www.yuque.com",
        "User-Agent": USER_AGENT,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
      },
      body,
      duplex: "half",
      signal: controller.signal,
    } as unknown as RequestInit & { duplex: "half" });

    const text = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        result: { error: "UPLOAD_FAILED", status: res.status, message: text.slice(0, 200) },
      };
    }

    let data: {
      data?: { filekey?: string; extname?: string; url?: string };
      filekey?: string;
      url?: string;
    };
    try {
      data = JSON.parse(text);
    } catch {
      // cookie 失效时上游回 JSON 之外的内容（HTML 登录页），不能归成网络错误
      return {
        ok: false,
        result: { error: "UPLOAD_BAD_RESPONSE", status: res.status, message: text.slice(0, 200) },
      };
    }
    const filekey = data?.data?.filekey || data?.filekey || "";
    if (!filekey) {
      // 200 + 无 filekey：以前仍返回 ok:true 和空 url，调用方会把空地址当成上传成功
      return {
        ok: false,
        result: { error: "UPLOAD_NO_FILEKEY", status: res.status, message: text.slice(0, 200) },
      };
    }
    const extname = data?.data?.extname || "";
    // accessUrl：语雀响应自带正式可访问地址（/attachments/...，登录后可下载）；缺失时兜底拼接
    // 注意：urlResult（cdn.nlark.com 直链）无签名 403，形同废字段，保留仅为兼容旧调用方
    const accessUrl =
      data?.data?.url || data?.url || (filekey ? `https://www.yuque.com/attachments/${filekey}` : "");
    const urlResult = filekey ? `https://cdn.nlark.com/${filekey}` : "";

    return {
      ok: true,
      result: { success: true, url: urlResult, accessUrl, filekey, extname, type },
    };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      result: aborted
        ? {
            error: "UPLOAD_TIMEOUT",
            message: `上传超过 ${Math.round(UPLOAD_TIMEOUT_MS / 60000)} 分钟未完成，已中止；大文件请配合 mcporter --timeout（毫秒）使用，并建议按 ~90MB 分卷`,
          }
        : { error: "NETWORK_ERROR", message: err instanceof Error ? err.message : String(err) },
    };
  } finally {
    clearTimeout(timer);
  }
}

