import { describe, expect, it } from "vitest";
import blocks from "../__fixtures__/doc-block/v1.json" with { type: "json" };
import callout from "../__fixtures__/doc-block/v3-callout.json" with { type: "json" };
import { DocBlock } from "./blocks.ts";
import { BLOCK_TYPES, DOC_FRAGMENT, DOC_SCHEMA_VERSION } from "./schema.ts";

const para = (content: unknown, extra: object = {}) => ({ id: "x", type: "paragraph", content, children: [], ...extra });

describe("DocBlock", () => {
  it("fixture has one block of every type", () => {
    const seen = new Set<string>();
    const walk = (list: Array<{ type: string; children?: unknown }>): void => {
      for (const block of list) {
        seen.add(block.type);
        walk((block.children as typeof list | undefined) ?? []);
      }
    };
    walk(blocks);
    walk(callout);
    expect([...seen].sort()).toEqual([...BLOCK_TYPES].sort());
  });

  it("constants", () => {
    expect(DOC_SCHEMA_VERSION).toBe(5);
    expect(DOC_FRAGMENT).toBe("document-store");
  });

  it.each([
    ["javascript: link", para([{ type: "link", href: "javascript:alert(1)", content: [] }])],
    ["data: image", { id: "i", type: "image", props: { url: "data:image/png;base64,AA", caption: "" }, children: [] }],
    ["http: image", { id: "i", type: "image", props: { url: "http://example.com/a.png", caption: "" }, children: [] }],
    ["heading level 4", { id: "h", type: "heading", props: { level: 4 }, content: [], children: [] }],
    ["dateMention without a real day", para([{ type: "dateMention", props: { date: "2026-02-30" } }])],
    ["pageMention without a uuid", para([{ type: "pageMention", props: { pageId: "x" } }])],
    ["unknown type", { id: "u", type: "hologram", children: [] }],
    ["missing children", { id: "u", type: "divider" }],
    ["invalid nested child", para([], { children: [{ id: "n", type: "file", props: { url: "javascript:1", name: "a" }, children: [] }] })],
  ])("rejects %s", (_name, raw) => {
    expect(DocBlock.safeParse(raw).success).toBe(false);
  });

  it("accepts a pageMention inline (doc schema v2)", () => {
    const pageId = "01950000-0000-7000-8000-000000000002";
    expect(DocBlock.safeParse(para([{ type: "pageMention", props: { pageId } }])).success).toBe(true);
  });

  it("keeps a callout's icon short", () => {
    const block = (icon: string) => ({ id: "c", type: "callout", props: { icon }, content: [], children: [] });
    expect(DocBlock.safeParse(block("")).success).toBe(true);
    expect(DocBlock.safeParse(block("x".repeat(17))).success).toBe(false);
  });

  it("allows an empty media url (placeholder block)", () => {
    expect(DocBlock.safeParse({ id: "i", type: "image", props: { url: "", caption: "" }, children: [] }).success).toBe(true);
  });
});
