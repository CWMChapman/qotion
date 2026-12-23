import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(`../../../../${rel}`, import.meta.url)), "utf8");

const lines = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));

// Instructions of the last build stage (everything after the last FROM).
function lastStage(text: string): string[] {
  const all = lines(text);
  const start = all.reduce((idx, line, i) => (/^FROM\s/i.test(line) ? i : idx), -1);
  return all.slice(start);
}

describe("Dockerfile", () => {
  const dockerfile = read("Dockerfile");
  const stage = lastStage(dockerfile);

  it("final stage runs as the node user", () => {
    const users = stage.filter((line) => /^USER\s/i.test(line));
    expect(users.at(-1)).toBe("USER node");
  });

  it("declares no secret ARG or ENV", () => {
    expect(lines(dockerfile).filter((line) => /^(ARG|ENV)\s.*(SECRET|TOKEN|PASSWORD)/i.test(line))).toEqual([]);
  });

  it("every FROM pins its base image by digest (S5)", () => {
    const froms = lines(dockerfile).filter((line) => /^FROM\s/i.test(line));
    expect(froms.length).toBeGreaterThan(1);
    for (const from of froms) expect(from).toMatch(/@sha256:[0-9a-f]{64}/);
  });

  it("final stage copies only dist, node_modules and web", () => {
    const copies = stage.filter((line) => /^COPY\s/i.test(line));
    expect(copies.length).toBeGreaterThan(0);
    for (const copy of copies) {
      expect(copy).not.toMatch(/\spackages\b|\ssrc\b|\/src\b|\/packages\b/);
    }
    const targets = copies.map((line) => line.split(/\s+/).at(-1));
    expect(targets).toEqual(expect.arrayContaining(["./node_modules", "./dist", "./web"]));
  });
});

describe(".dockerignore", () => {
  const ignore = new Set(lines(read(".dockerignore")));

  it.each([".env*", ".data", "scripts/notion-raw"])("ignores %s", (pattern) => {
    expect(ignore.has(pattern)).toBe(true);
  });

  it("re-includes .env.example", () => {
    expect(ignore.has("!.env.example")).toBe(true);
  });
});
