import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadFixtureExport } from "./fixture.ts";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(here, "..", "..", "..", "..", "..", "..");
const RAW_ROOT = join(REPO_ROOT, "scripts", "notion-raw");
const SYNTHETIC_ROOT = join(here, "__fixtures__", "synthetic-image");

const ROW_ID = "00000000-0000-4000-8000-000000000201";

describe("loadFixtureExport: invented Event Planner export", () => {
  it("loads 111 rows, 20 properties, 8 views and 86 bodies", async () => {
    const exp = await loadFixtureExport({ rootDir: RAW_ROOT });
    expect(exp.source).toBe("fixture");
    expect(exp.rows).toHaveLength(111);
    expect(exp.properties).toHaveLength(20);
    expect(exp.views).toHaveLength(8);
    const bodyIds = Object.keys(exp.bodies);
    expect(bodyIds).toHaveLength(86);
    const rowIds = new Set(exp.rows.map((r) => r.id));
    expect(bodyIds.filter((id) => !rowIds.has(id))).toEqual([]);
    expect(exp.rows.filter((r) => !(r.id in exp.bodies))).toHaveLength(25);
  });

  it("maps checkbox and date values of a known row", async () => {
    const exp = await loadFixtureExport({ rootDir: RAW_ROOT });
    const row = exp.rows.find((r) => r.id === ROW_ID);
    expect(row?.props["Budget OK"]).toEqual({ type: "checkbox", value: true });
    expect(row?.props["Event Date"]).toEqual({ type: "date", start: "2026-10-30", end: null, isDatetime: false });
    expect(row?.createdTime).toBe("2026-11-02T09:00:00Z");
  });

  it("maps a title to one rich-text span and a select to its option name", async () => {
    const exp = await loadFixtureExport({ rootDir: RAW_ROOT });
    const row = exp.rows.find((r) => r.id === ROW_ID);
    expect(row?.props["Event"]).toEqual({ type: "rich_text", spans: [{ text: "Herb garden tour in the library corner #1" }] });
    expect(row?.props["Status"]).toEqual({ type: "option", name: "Done" });
  });
});

describe("loadFixtureExport: synthetic image fixture", () => {
  it("marks a property of an unmapped type as unsupported and still creates its rows", async () => {
    const exp = await loadFixtureExport({ rootDir: SYNTHETIC_ROOT });
    const people = exp.properties.find((p) => p.name === "People");
    expect(people).toMatchObject({ name: "People", type: "unsupported", notionType: "people" });
    expect(exp.rows).toHaveLength(2);
    const diagram = exp.rows.find((r) => r.id === "11111111-1111-4111-8111-111111111111");
    expect(diagram?.props["People"]).toBeUndefined();
  });

  it("parses the body's Notion-hosted and external images", async () => {
    const exp = await loadFixtureExport({ rootDir: SYNTHETIC_ROOT });
    const blocks = exp.bodies["11111111-1111-4111-8111-111111111111"] ?? [];
    const images = blocks.filter((b) => b.type === "image").map((b) => b.image?.kind);
    expect(images).toEqual(["notion-hosted", "external"]);
  });
});

describe("loadFixtureExport: page covers", () => {
  it("passes a raw row's cover through and leaves other rows without one", async () => {
    const rootDir = await mkdtemp(join(tmpdir(), "tn-cover-"));
    await cp(SYNTHETIC_ROOT, rootDir, { recursive: true });
    const rows = JSON.parse(await readFile(join(rootDir, "rows.json"), "utf8")) as Record<string, unknown>[];
    const cover = { type: "external", url: "https://images.example.com/cover.jpg" };
    await writeFile(join(rootDir, "rows.json"), JSON.stringify(rows.map((row, i) => (i === 0 ? { ...row, cover } : row))));
    const exp = await loadFixtureExport({ rootDir });
    expect(exp.rows.map((r) => r.cover)).toEqual([cover, undefined]);
    await rm(rootDir, { recursive: true, force: true });
  });
});

describe("loadFixtureExport: multi-select cells", () => {
  it.each<[unknown, string[]]>([
    ['["A","B"]', ["A", "B"]],
    [["A"], ["A"]],
    ["A", ["A"]],
    ["", []],
  ])("reads %j", async (cell, names) => {
    const root = await mkdtemp(join(tmpdir(), "tn-fixture-"));
    try {
      const schema = { database: { id: "db", title: "T" }, properties: [{ name: "Tags", type: "multi_select", options: [] }] };
      await writeFile(join(root, "schema.json"), JSON.stringify(schema));
      await writeFile(join(root, "rows.json"), JSON.stringify([{ id: ROW_ID, createdTime: "2026-12-01 00:00:00Z", Tags: cell }]));
      await cp(join(SYNTHETIC_ROOT, "bodies"), join(root, "bodies"), { recursive: true });
      const exp = await loadFixtureExport({ rootDir: root });
      expect(exp.rows[0]?.props["Tags"]).toEqual({ type: "options", names });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
