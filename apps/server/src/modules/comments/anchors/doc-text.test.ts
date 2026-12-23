import { readdirSync, readFileSync } from "node:fs";
import type { FlatBlock } from "@tn/core/domain";
import { describe, expect, it } from "vitest";
import { blocksToYDoc } from "../../content/index.ts";
import { readDocText, resolvePoint, resolveRange } from "./doc-text.ts";
import { around, deleteBlock, paragraphs, point } from "./test-doc.ts";

const FIXTURES = new URL("../../../../../../packages/core/src/domain/comments/__fixtures__/block-text/", import.meta.url);

const shape = (blocks: FlatBlock[]) =>
  blocks.map(({ blockId, text, runs, content, cell }) => ({
    blockId,
    cell,
    text,
    nonText: content === null,
    runs: runs.map(({ start, length, kind, refIndex }) => ({ start, length, kind, refIndex })),
  }));

describe("server block text", () => {
  it.each(readdirSync(FIXTURES))("flattens %s as core expects", (name) => {
    const fixture = JSON.parse(readFileSync(new URL(name, FIXTURES), "utf8")) as { blocks: never[]; expected: unknown };
    expect(shape(readDocText(blocksToYDoc(fixture.blocks)).blocks)).toEqual(fixture.expected);
  });

  it("answers gone for a deleted block that is not collected yet", () => {
    const doc = paragraphs(["a", "first"], ["b", "second"]);
    const range = around(doc, "b", "second");
    doc.gc = false;
    deleteBlock(doc, "b");
    const text = readDocText(doc);
    expect(resolvePoint(text, range.start)).toEqual({ state: "gone" });
    expect(resolveRange(text, range)).toEqual({ state: "gone" });
  });

  it("answers gone for a collected block", () => {
    const doc = paragraphs(["a", "first"], ["b", "second"]);
    const range = around(doc, "b", "second");
    deleteBlock(doc, "b");
    expect(resolveRange(readDocText(doc), range)).toEqual({ state: "gone" });
  });

  it("joins a range across blocks with a newline", () => {
    const doc = paragraphs(["a", "alpha"], ["b", "beta"]);
    const range = { start: point(doc, ["a", 2], "start"), end: point(doc, ["b", 2], "end") };
    expect(resolveRange(readDocText(doc), range)).toMatchObject({ state: "ok", text: "pha\nbe" });
  });
});
