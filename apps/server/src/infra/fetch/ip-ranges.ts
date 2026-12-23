import { isIPv4, isIPv6 } from "node:net";

const BLOCKED_V4_CIDRS: ReadonlyArray<readonly [network: number, mask: number]> = [
  [0x00000000, 0xff000000], // 0.0.0.0/8
  [0x0a000000, 0xff000000], // 10.0.0.0/8
  [0x64400000, 0xffc00000], // 100.64.0.0/10
  [0x7f000000, 0xff000000], // 127.0.0.0/8
  [0xa9fe0000, 0xffff0000], // 169.254.0.0/16
  [0xac100000, 0xfff00000], // 172.16.0.0/12
  [0xc0000000, 0xffffff00], // 192.0.0.0/24
  [0xc0000200, 0xffffff00], // 192.0.2.0/24
  [0xc0586300, 0xffffff00], // 192.88.99.0/24 (6to4 relay anycast)
  [0xc0a80000, 0xffff0000], // 192.168.0.0/16
  [0xc6120000, 0xfffe0000], // 198.18.0.0/15
  [0xc6336400, 0xffffff00], // 198.51.100.0/24
  [0xcb007100, 0xffffff00], // 203.0.113.0/24
  [0xe0000000, 0xf0000000], // 224.0.0.0/4
  [0xf0000000, 0xf0000000], // 240.0.0.0/4 (includes 255.255.255.255)
];

function parseIpv4Int(ip: string): number | null {
  if (!isIPv4(ip)) return null;
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    value = ((value << 8) | Number(part)) >>> 0;
  }
  return value;
}

function isBlockedV4Int(addr: number): boolean {
  for (const [network, mask] of BLOCKED_V4_CIDRS) {
    if ((addr & mask) >>> 0 === network) return true;
  }
  return false;
}

function parseHextetGroup(group: string): number[] | null {
  if (group === "") return [];
  const parts = group.split(":");
  const result: number[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === undefined) return null;
    if (i === parts.length - 1 && part.includes(".")) {
      const v4 = parseIpv4Int(part);
      if (v4 === null) return null;
      result.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      continue;
    }
    result.push(Number.parseInt(part, 16));
  }
  return result;
}

function parseIpv6Hextets(ip: string): number[] | null {
  const zoneIdx = ip.indexOf("%");
  const clean = zoneIdx === -1 ? ip : ip.slice(0, zoneIdx);
  if (!isIPv6(clean)) return null;

  const [head, tail, ...rest] = clean.split("::");
  if (rest.length > 0 || head === undefined) return null;

  const headVals = parseHextetGroup(head);
  if (headVals === null) return null;

  if (tail === undefined) {
    return headVals.length === 8 ? headVals : null;
  }

  const tailVals = parseHextetGroup(tail);
  if (tailVals === null) return null;

  const missing = 8 - headVals.length - tailVals.length;
  if (missing < 0) return null;
  return [...headVals, ...new Array<number>(missing).fill(0), ...tailVals];
}

function isAllZero(values: number[], start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    if (values[i] !== 0) return false;
  }
  return true;
}

function embeddedV4(high: number, low: number): number {
  return ((high << 16) | low) >>> 0;
}

/** Blocked IPv6 prefixes given as their leading hextets (each a /16 multiple). */
const BLOCKED_V6_PREFIXES: ReadonlyArray<readonly number[]> = [
  [0, 0, 0, 0, 0, 0], // ::/96 IPv4-compatible (includes :: and ::1)
  [0, 0, 0, 0, 0xffff, 0], // ::ffff:0:0:0/96 SIIT
  [0x0100, 0, 0, 0], // 100::/64 discard
  [0x0064, 0xff9b, 0x0001], // 64:ff9b:1::/48 local-use NAT64
  [0x2001, 0], // 2001::/32 Teredo
  [0x2001, 0x0db8], // 2001:db8::/32 documentation
];

function isBlockedV6Special(h: number[]): boolean {
  return BLOCKED_V6_PREFIXES.some((prefix) => prefix.every((value, i) => h[i] === value));
}

function isBlockedV6Scoped(h0: number): boolean {
  if ((h0 & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((h0 & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((h0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  return (h0 & 0xff00) === 0xff00; // ff00::/8
}

function isV4Mapped(h: number[]): boolean {
  return isAllZero(h, 0, 5) && h[5] === 0xffff;
}

function isNat64(h: number[]): boolean {
  return h[0] === 0x0064 && h[1] === 0xff9b && isAllZero(h, 2, 6);
}

function isBlockedEmbeddedV4(h: number[]): boolean {
  const [h0 = 0, h1 = 0, h2 = 0, , , , h6 = 0, h7 = 0] = h;
  if (isV4Mapped(h) || isNat64(h)) return isBlockedV4Int(embeddedV4(h6, h7));
  if (h0 === 0x2002) return isBlockedV4Int(embeddedV4(h1, h2)); // 2002::/16
  return false;
}

function isBlockedV6Hextets(h: number[]): boolean {
  return isBlockedV6Special(h) || isBlockedV6Scoped(h[0] ?? 0) || isBlockedEmbeddedV4(h);
}

/**
 * Returns true if `ip` is in a private, loopback, link-local, documentation, multicast,
 * or otherwise SSRF-blocked range (including IPv4-mapped, NAT64, and 6to4 embedded v4),
 * or if `ip` cannot be parsed as a valid IPv4/IPv6 address.
 */
export function isBlockedAddress(ip: string): boolean {
  const v4 = parseIpv4Int(ip);
  if (v4 !== null) return isBlockedV4Int(v4);
  const v6 = parseIpv6Hextets(ip);
  if (v6 !== null) return isBlockedV6Hextets(v6);
  return true;
}
