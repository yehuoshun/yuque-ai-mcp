/**
 * ssrf — 外部抓取 URL 的 SSRF 防护
 *
 * 校验目标 URL 必须解析到公网地址（IPv4/IPv6 全范围排除表），
 * 成功时返回解析后的 URL 与已校验 IP，调用方必须直接连接该 IP。
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

function isPublicIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && ((b === 168) || (b === 0 && (c === 0 || c === 2)))) return false;
  if (a === 198 && ((b >= 18 && b <= 19) || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function ipv6Bytes(address: string): number[] | null {
  let value = address.toLowerCase().split("%")[0];
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    const ipv4 = value.slice(lastColon + 1);
    if (!isIP(ipv4)) return null;
    const parts = ipv4.split(".").map(Number);
    value = `${value.slice(0, lastColon)}:${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if ([...head, ...tail].some(part => !/^[\da-f]{1,4}$/.test(part))) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const words = [...head, ...Array.from({ length: missing }, () => "0"), ...tail].map(part => parseInt(part, 16));
  return words.flatMap(word => [word >> 8, word & 0xff]);
}

function isPublicIp(address: string): boolean {
  if (isIP(address) === 4) return isPublicIpv4(address);
  if (isIP(address) !== 6) return false;
  const bytes = ipv6Bytes(address);
  if (!bytes) return false;
  // IPv4-compatible / IPv4-mapped IPv6 必须按内嵌 IPv4 的真实范围判断。
  if (bytes.slice(0, 10).every(b => b === 0) &&
      ((bytes[10] === 0 && bytes[11] === 0) || (bytes[10] === 0xff && bytes[11] === 0xff))) {
    return isPublicIpv4(bytes.slice(12).join("."));
  }
  // 仅接受全局单播 2000::/3；同时排除文档、6to4 与 Teredo 等特殊转换范围。
  if ((bytes[0] & 0xe0) !== 0x20) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return false;
  return true;
}

/**
 * 校验外部抓取 URL：仅 http/https、无 URL 凭据，且 DNS 返回的每一个地址都必须是公网地址。
 * 成功时返回解析后的 URL 和已校验 IP；调用方必须直接连接该 IP，避免 fetch 二次 DNS 解析造成重绑定。
 */
export type PublicHttpUrl = { ok: true; url: URL; address: string };
export type PublicHttpUrlValidation = PublicHttpUrl | { ok: false; error: string };

export async function validatePublicHttpUrl(raw: string): Promise<PublicHttpUrlValidation> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "URL 格式无效" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "URL 仅允许 http/https" };
  if (url.username || url.password) return { ok: false, error: "URL 不允许携带用户名或密码" };
  try {
    const hostname = url.hostname;
    const lookupHost = hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
    const addresses = await lookup(lookupHost, { all: true, verbatim: true });
    if (addresses.length === 0) return { ok: false, error: "URL 主机没有可用 DNS 地址" };
    const rejected = addresses.find(entry => !isPublicIp(entry.address));
    if (rejected) return { ok: false, error: `URL 主机解析到非公网地址: ${rejected.address}` };
    return { ok: true, url, address: addresses[0].address };
  } catch (err) {
    return { ok: false, error: `URL 主机 DNS 解析失败: ${err instanceof Error ? err.message : String(err)}` };
  }
}
