import {
  ImportReport,
  NotionExport,
  TeamId,
  UserId,
  WorkspaceId,
  parseImportReport,
  parseNotionExport,
} from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../test/harness/clock.ts";
import { formatReport, parseImportArgs, runImportCli, type ImportCliDeps } from "./import-notion.ts";

const USER_ID = UserId.parse("01950000-0000-7000-8000-000000000001");
const WORKSPACE_ID = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const TEAM_ID = TeamId.parse("01950000-0000-7000-8000-000000000020");

const SAMPLE_EXPORT: NotionExport = parseNotionExport({
  v: 1,
  source: "fixture",
  database: { id: "5a1c0de0000040008000000000000001", title: "Event Planner" },
  properties: [{ name: "Name", type: "title", notionType: "title" }],
  views: [],
  rows: [],
  bodies: {},
});

const SAMPLE_REPORT: ImportReport = parseImportReport({
  v: 1,
  source: "fixture",
  databaseId: "5a1c0de0000040008000000000000001",
  dryRun: true,
  collection: { action: "create", collectionId: null, pageId: null },
  properties: { created: 1, updated: 0, unchanged: 0, skipped: 0 },
  options: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
  views: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
  rows: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
  bodies: { written: 0, skipped: 0 },
  files: { downloaded: 0, linked: 0, failed: 0 },
  unsupported: [],
  warnings: [],
});

function makeDeps(overrides: Partial<ImportCliDeps> = {}) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const deps: ImportCliDeps = {
    loadFixture: async () => SAMPLE_EXPORT,
    loadApi: async () => ({ ...SAMPLE_EXPORT, source: "api" }),
    importer: { run: async () => SAMPLE_REPORT },
    resolveTarget: async () => ({
      ctx: {
        actor: { kind: "user", userId: USER_ID },
        accountIndex: null,
        sessionId: null,
        requestId: "req-1",
        clientMutationId: "cmid-1",
        now: FIXED_NOW,
        workspaceId: WORKSPACE_ID,
      },
      workspaceId: WORKSPACE_ID,
      teamId: TEAM_ID,
    }),
    env: { nodeEnv: "test" },
    out: {
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
    },
    ...overrides,
  };
  return { deps, stdout, stderr };
}

describe("parseImportArgs", () => {
  it.each([
    {
      name: "fixture defaults",
      argv: ["--source", "fixture", "--workspace", "acme"],
      expected: {
        source: "fixture",
        workspace: "acme",
        team: "General",
        dryRun: false,
        refreshBodies: false,
        refreshViews: false,
        json: false,
      },
    },
    {
      name: "api with all flags",
      argv: [
        "--source=api",
        "--database=db123",
        "--workspace=acme",
        "--team=Programs",
        "--as=ada@test.local",
        "--dry-run",
        "--refresh-bodies",
        "--refresh-views",
        "--json",
      ],
      expected: {
        source: "api",
        database: "db123",
        workspace: "acme",
        team: "Programs",
        as: "ada@test.local",
        dryRun: true,
        refreshBodies: true,
        refreshViews: true,
        json: true,
      },
    },
  ])("parses valid args: $name", ({ argv, expected }) => {
    expect(parseImportArgs(argv)).toEqual(expected);
  });

  it.each([
    { name: "api without --database", argv: ["--source", "api", "--workspace", "acme"] },
    { name: "missing --workspace", argv: ["--source", "fixture"] },
    { name: "missing --source", argv: ["--workspace", "acme"] },
    { name: "unknown flag", argv: ["--source", "fixture", "--workspace", "acme", "--bogus"] },
    { name: "missing flag value", argv: ["--source", "fixture", "--workspace"] },
  ])("rejects invalid args: $name", ({ argv }) => {
    expect(() => parseImportArgs(argv)).toThrow();
  });
});

describe("runImportCli", () => {
  it.each([
    {
      name: "fixture in production → IMPORT_SOURCE_UNAVAILABLE",
      argv: ["--source", "fixture", "--workspace", "acme"],
      env: { nodeEnv: "production" },
      expectedCode: 1,
      stderrIncludes: "IMPORT_SOURCE_UNAVAILABLE",
    },
    {
      name: "api without token → IMPORT_SOURCE_UNAVAILABLE",
      argv: ["--source", "api", "--database", "db123", "--workspace", "acme"],
      env: { nodeEnv: "development" },
      expectedCode: 1,
      stderrIncludes: "IMPORT_SOURCE_UNAVAILABLE",
    },
    {
      name: "api with whitespace token → IMPORT_SOURCE_UNAVAILABLE",
      argv: ["--source", "api", "--database", "db123", "--workspace", "acme"],
      env: { nodeEnv: "production", notionToken: "   " },
      expectedCode: 1,
      stderrIncludes: "IMPORT_SOURCE_UNAVAILABLE",
    },
  ])("$name", async ({ argv, env, expectedCode, stderrIncludes }) => {
    const { deps, stdout, stderr } = makeDeps({ env });
    const code = await runImportCli(argv, deps);
    expect(code).toBe(expectedCode);
    expect(stdout).toEqual([]);
    expect(stderr.join("\n")).toContain(stderrIncludes);
  });

  it("never prints the NOTION_TOKEN value on success or failure", async () => {
    const secret = "ntn_super_secret_token_987654321";
    const ok = makeDeps({
      env: { nodeEnv: "production", notionToken: secret },
      importer: {
        run: async () => ({ ...SAMPLE_REPORT, source: "api", warnings: [`leak check ${secret}`] }),
      },
    });
    const okCode = await runImportCli(["--source", "api", "--database", "db1", "--workspace", "acme", "--json"], ok.deps);
    expect(okCode).toBe(0);
    expect(ok.stdout.join("\n")).not.toContain(secret);
    expect(ok.stderr.join("\n")).not.toContain(secret);

    const fail = makeDeps({
      env: { nodeEnv: "production", notionToken: secret },
      loadApi: async () => {
        throw new Error(`Notion API failed for token ${secret}`);
      },
    });
    const failCode = await runImportCli(["--source", "api", "--database", "db1", "--workspace", "acme"], fail.deps);
    expect(failCode).toBe(1);
    expect(fail.stdout.join("\n")).not.toContain(secret);
    expect(fail.stderr.join("\n")).not.toContain(secret);
    expect(fail.stderr.join("\n")).toContain("[REDACTED]");
  });

  it("outputs valid JSON with --json and formatted table without --json", async () => {
    const jsonRun = makeDeps();
    const jsonCode = await runImportCli(["--source", "fixture", "--workspace", "acme", "--dry-run", "--json"], jsonRun.deps);
    expect(jsonCode).toBe(0);
    const parsed = parseImportReport(JSON.parse(jsonRun.stdout.join("\n")));
    expect(parsed.dryRun).toBe(true);

    const tableRun = makeDeps();
    const tableCode = await runImportCli(["--source", "fixture", "--workspace", "acme", "--dry-run"], tableRun.deps);
    expect(tableCode).toBe(0);
    expect(tableRun.stdout[0]).toContain("Import (fixture, dry-run)");
    expect(tableRun.stdout[0]).toContain("properties");
  });
});

describe("formatReport", () => {
  it("includes unsupported items and warnings when present", () => {
    const formatted = formatReport({
      ...SAMPLE_REPORT,
      unsupported: [{ kind: "property", name: "Assignee", notionType: "people", detail: "not supported" }],
      warnings: ["Row 1 skipped"],
    });
    expect(formatted).toContain("Assignee (people): not supported");
    expect(formatted).toContain("Row 1 skipped");
  });
});
