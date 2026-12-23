import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildArgs, parseHttpsPort, parsePort } from "../../../../scripts/tailscale-serve.ts";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const serverSrc = join(repoRoot, "apps/server/src");

describe("buildArgs", () => {
  it.each([
    ["serve", 3000, ["serve", "--bg", "--https=443", "http://127.0.0.1:3000"]],
    ["off", 3000, ["serve", "--https=443", "off"]],
    ["status", 3000, ["serve", "status"]],
  ])("%s on port %i", (cmd, port, expected) => {
    expect(buildArgs(cmd, port)).toEqual(expected);
  });

  it("serves on 8443 when asked, for a machine whose 443 is taken", () => {
    expect(buildArgs("serve", 4319, "8443")).toEqual(["serve", "--bg", "--https=8443", "http://127.0.0.1:4319"]);
    expect(buildArgs("off", 4319, "8443")).toEqual(["serve", "--https=8443", "off"]);
  });

  it.each(["serve", "off", "status"])("%s never mentions funnel", (cmd) => {
    expect(buildArgs(cmd, 3000).join(" ")).not.toMatch(/funnel/i);
  });

  it.each(["funnel", "", "SERVE", "reset"])("unknown command %j throws", (cmd) => {
    expect(() => buildArgs(cmd, 3000)).toThrow(/unknown command/);
  });
});

describe("parseHttpsPort", () => {
  it.each([
    [undefined, "443"],
    ["8443", "8443"],
    ["10000", "10000"],
  ])("accepts %j", (raw, expected) => {
    expect(parseHttpsPort(raw)).toBe(expected);
  });

  it.each(["80", "3000", "", "8443 "])("rejects %j", (raw) => {
    expect(() => parseHttpsPort(raw)).toThrow(/443, 8443, 10000/);
  });
});

describe("parsePort", () => {
  it.each([
    ["1", 1],
    ["3000", 3000],
    ["65535", 65535],
  ])("accepts %j", (raw, expected) => {
    expect(parsePort(raw)).toBe(expected);
  });

  it.each(["0", "65536", "3.5", "abc", "", "-1", " 3000"])("rejects %j", (raw) => {
    expect(() => parsePort(raw)).toThrow();
  });
});

describe("app source", () => {
  it("never reads a Tailscale-User header", () => {
    const hits = readdirSync(serverSrc, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts"))
      .filter((name) => /tailscale-user/i.test(readFileSync(join(serverSrc, name), "utf8")))
      .map((name) => relative(repoRoot, join(serverSrc, name)));
    expect(hits).toEqual([]);
  });
});
