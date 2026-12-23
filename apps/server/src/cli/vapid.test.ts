import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runVapidCli } from "./vapid.ts";

const tempDirs: string[] = [];

function makeTempEnv(initialContent?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tn-vapid-"));
  tempDirs.push(dir);
  const file = join(dir, ".env");
  if (initialContent !== undefined) writeFileSync(file, initialContent, { encoding: "utf8", mode: 0o644 });
  return file;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("vapid CLI", () => {
  it("skips a bare -- before the options (how the root script passes them past Node)", () => {
    const envFile = makeTempEnv("A=1\n");
    const code = runVapidCli(["--", "--env-file", envFile], { stdout: () => undefined, stderr: () => undefined });
    expect(code).toBe(0);
    expect(readFileSync(envFile, "utf8")).toContain("VAPID_PUBLIC_KEY=");
  });

  it("writes 3 VAPID lines, preserves other lines byte-identically, sets mode 0600, and prints only the public key", () => {
    const envFile = makeTempEnv("# Header comment\nBETTER_AUTH_SECRET=x\nDATABASE_URL=postgres://tn:tn@127.0.0.1/tn\n");
    const out: string[] = [];
    const err: string[] = [];

    const code = runVapidCli(["--env-file", envFile], {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    });

    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(out).toHaveLength(1);
    const pubKey = out[0] ?? "";
    const decodedPub = Buffer.from(pubKey, "base64url");
    expect(decodedPub.length).toBe(65);
    expect(decodedPub[0]).toBe(0x04);

    const content = readFileSync(envFile, "utf8");
    expect(content).toContain("# Header comment\nBETTER_AUTH_SECRET=x\nDATABASE_URL=postgres://tn:tn@127.0.0.1/tn\n");
    expect(content).toContain(`VAPID_PUBLIC_KEY=${pubKey}\n`);
    expect(content).toMatch(/VAPID_PRIVATE_KEY=[A-Za-z0-9_-]{40,}\n/);
    expect(content).toContain("VAPID_SUBJECT=mailto:admin@example.com\n");
    const privMatch = content.match(/VAPID_PRIVATE_KEY=([^\n]+)/);
    expect(privMatch?.[1]).toBeTruthy();
    expect(out[0]).not.toContain(privMatch?.[1] ?? "");
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
  });

  it("exits non-zero without changing the file when VAPID_* already exists without --force", () => {
    const initial = "BETTER_AUTH_SECRET=x\nVAPID_PUBLIC_KEY=old-pub\n";
    const envFile = makeTempEnv(initial);
    const out: string[] = [];
    const err: string[] = [];

    const code = runVapidCli(["--env-file", envFile], {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    });

    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err.length).toBeGreaterThan(0);
    expect(readFileSync(envFile, "utf8")).toBe(initial);
  });

  it("replaces only VAPID_* lines when --force is passed", () => {
    const initial = [
      "BETTER_AUTH_SECRET=x",
      "VAPID_PUBLIC_KEY=old-pub",
      "OTHER_VAR=keep-me",
      "VAPID_PRIVATE_KEY=old-priv",
      "VAPID_SUBJECT=mailto:old@example.com",
      "",
    ].join("\n");
    const envFile = makeTempEnv(initial);
    const out: string[] = [];

    const code = runVapidCli(["--env-file", envFile, "--force"], {
      stdout: (line) => out.push(line),
      stderr: () => undefined,
    });

    expect(code).toBe(0);
    expect(out).toHaveLength(1);
    const lines = readFileSync(envFile, "utf8").split("\n");
    expect(lines[0]).toBe("BETTER_AUTH_SECRET=x");
    expect(lines[1]).toBe(`VAPID_PUBLIC_KEY=${out[0]}`);
    expect(lines[2]).toBe("OTHER_VAR=keep-me");
    expect(lines[3]).toMatch(/^VAPID_PRIVATE_KEY=[A-Za-z0-9_-]+$/);
    expect(lines[3]).not.toBe("VAPID_PRIVATE_KEY=old-priv");
    expect(lines[4]).toBe("VAPID_SUBJECT=mailto:admin@example.com");
    expect(lines[5]).toBe("");
    // Private key must not be printed to stdout.
    const privValue = lines[3]?.slice("VAPID_PRIVATE_KEY=".length) ?? "";
    expect(out.join("\n")).not.toContain(privValue);
  });
});
