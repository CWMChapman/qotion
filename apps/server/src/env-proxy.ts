import { isIP } from "node:net";

function isValidProxyEntry(entry: string): boolean {
  if (entry === "*" || entry === "true" || entry === "false") return false;
  const slash = entry.indexOf("/");
  if (slash === -1) return isIP(entry) !== 0;
  const ip = entry.slice(0, slash);
  const prefixStr = entry.slice(slash + 1);
  if (!/^\d+$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);
  const version = isIP(ip);
  if (version === 4) return prefix >= 1 && prefix <= 32;
  if (version === 6) return prefix >= 1 && prefix <= 128;
  return false;
}

export function parseTrustProxy(raw: string | undefined): string[] | null {
  if (raw === undefined) return ["127.0.0.1", "::1"];
  const entries = raw.split(",").map((s) => s.trim());
  if (entries.length === 0 || entries.some((e) => e.length === 0 || !isValidProxyEntry(e))) {
    return null;
  }
  return entries;
}
