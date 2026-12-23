import { describe, expect, it } from "vitest";
import { isBlockedAddress } from "./ip-ranges.ts";

describe("isBlockedAddress", () => {
  const blockedCases: Array<[ip: string, reason: string]> = [
    ["0.0.0.0", "0/8 current network"],
    ["10.0.0.1", "10/8 RFC1918"],
    ["100.64.0.1", "100.64/10 CGNAT"],
    ["100.127.255.254", "100.64/10 CGNAT upper bound"],
    ["127.0.0.1", "127/8 loopback"],
    ["169.254.169.254", "169.254/16 link-local / metadata"],
    ["172.16.0.1", "172.16/12 RFC1918"],
    ["172.31.255.254", "172.16/12 RFC1918 upper bound"],
    ["192.0.0.1", "192.0.0/24 IETF protocol"],
    ["192.0.2.1", "192.0.2/24 TEST-NET-1"],
    ["192.168.1.1", "192.168/16 RFC1918"],
    ["198.18.0.1", "198.18/15 benchmarking"],
    ["198.51.100.1", "198.51.100/24 TEST-NET-2"],
    ["203.0.113.1", "203.0.113/24 TEST-NET-3"],
    ["224.0.0.1", "224/4 multicast"],
    ["240.0.0.1", "240/4 reserved"],
    ["255.255.255.255", "broadcast"],
    ["::", "IPv6 unspecified"],
    ["::1", "IPv6 loopback"],
    ["100::1", "100::/64 discard"],
    ["2001:db8::1", "2001:db8::/32 documentation"],
    ["fc00::1", "fc00::/7 ULA"],
    ["fd12:3456::1", "fc00::/7 ULA fd"],
    ["fe80::1", "fe80::/10 link-local"],
    ["fe80::1%eth0", "fe80::/10 link-local with zone"],
    ["ff00::1", "ff00::/8 multicast"],
    ["::ffff:127.0.0.1", "IPv4-mapped loopback"],
    ["::ffff:7f00:1", "IPv4-mapped loopback hex"],
    ["::ffff:10.0.0.1", "IPv4-mapped RFC1918"],
    ["64:ff9b::10.0.0.1", "NAT64 embedded private v4"],
    ["64:ff9b::7f00:1", "NAT64 embedded loopback hex"],
    ["2002:7f00:1::", "6to4 embedded 127.0.0.1"],
    ["2002:0a00:0001::", "6to4 embedded 10.0.0.1"],
    ["192.88.99.1", "192.88.99/24 6to4 relay anycast"],
    ["64:ff9b:1::a00:1", "64:ff9b:1::/48 local-use NAT64"],
    ["64:ff9b:1:ffff::8.8.8.8", "64:ff9b:1::/48 local-use NAT64, public v4 inside"],
    ["::127.0.0.1", "::/96 IPv4-compatible loopback"],
    ["::8.8.8.8", "::/96 IPv4-compatible, deprecated"],
    ["::ffff:0:7f00:1", "::ffff:0:0:0/96 SIIT loopback"],
    ["::ffff:0:808:808", "::ffff:0:0:0/96 SIIT"],
    ["fec0::1", "fec0::/10 site-local"],
    ["feff::1", "fec0::/10 site-local upper bound"],
    ["2001::1", "2001::/32 Teredo"],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001::/32 Teredo"],
    ["not-an-ip", "unparseable fails closed"],
  ];

  it.each(blockedCases)("blocks %s (%s)", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  const allowedCases: Array<[ip: string, reason: string]> = [
    ["8.8.8.8", "public IPv4"],
    ["1.1.1.1", "public IPv4"],
    ["100.128.0.1", "just above CGNAT"],
    ["172.15.255.255", "just below 172.16/12"],
    ["172.32.0.1", "just above 172.16/12"],
    ["2606:4700:4700::1111", "public IPv6"],
    ["::ffff:8.8.8.8", "IPv4-mapped public v4"],
    ["64:ff9b::8.8.8.8", "NAT64 public v4"],
    ["2002:0808:0808::", "6to4 embedded 8.8.8.8"],
    ["192.88.100.1", "just above 192.88.99/24"],
    ["64:ff9b:2::1", "just above 64:ff9b:1::/48"],
    ["2001:1::1", "just above 2001::/32"],
  ];

  it.each(allowedCases)("allows %s (%s)", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});
