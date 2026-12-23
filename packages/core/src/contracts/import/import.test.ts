import { describe, expect, it } from "vitest";
import externalRefMetaV1 from "../__fixtures__/external-ref-meta/v1.json" with { type: "json" };
import importReportV1 from "../__fixtures__/import-report/v1.json" with { type: "json" };
import notionExportV1 from "../__fixtures__/notion-export/v1.json" with { type: "json" };
import { parseExternalRefMeta, parseImportReport, parseNotionExport } from "../index.ts";

const jsonCopy = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe.each<[string, (raw: unknown) => unknown, unknown[]]>([
  ["notion-export", parseNotionExport, notionExportV1],
  ["import-report", parseImportReport, importReportV1],
  ["external-ref-meta", parseExternalRefMeta, externalRefMetaV1],
])("%s v1 fixtures", (_name, parse, docs) => {
  it.each(docs.map((doc, i) => [i, doc] as const))("document %i parses and survives a JSON round trip", (_i, doc) => {
    const parsed = parse(doc);
    expect(parse(jsonCopy(parsed))).toEqual(parsed);
  });
});

describe("notion export rejection", () => {
  const first = (): Record<string, unknown> => jsonCopy(notionExportV1[0]) as Record<string, unknown>;

  it("rejects a row with an unknown value type", () => {
    const doc = first();
    const rows = doc["rows"] as { props: Record<string, unknown> }[];
    rows[0]!.props["Post"] = { type: "relation", ids: [] };
    expect(() => parseNotionExport(doc)).toThrow();
  });

  it("rejects an unknown export version", () => {
    expect(() => parseNotionExport({ ...first(), v: 2 })).toThrow();
  });

  it("rejects an unknown block type", () => {
    const doc = first();
    doc["bodies"] = { r1: [{ type: "hologram" }] };
    expect(() => parseNotionExport(doc)).toThrow();
  });

  it("accepts nested children blocks", () => {
    const doc = first();
    doc["bodies"] = { r1: [{ type: "bulletListItem", children: [{ type: "paragraph" }] }] };
    expect(parseNotionExport(doc).bodies["r1"]?.[0]?.children?.[0]?.type).toBe("paragraph");
  });
});
