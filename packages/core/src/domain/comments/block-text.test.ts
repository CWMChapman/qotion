import { describe, expect, it } from "vitest";
import { BLOCK_TYPES, type BlockType } from "../../contracts/doc/schema.ts";
import emoji from "./__fixtures__/block-text/emoji.json" with { type: "json" };
import hardBreak from "./__fixtures__/block-text/hard-break.json" with { type: "json" };
import mentions from "./__fixtures__/block-text/mentions.json" with { type: "json" };
import nestedChildren from "./__fixtures__/block-text/nested-children.json" with { type: "json" };
import nonText from "./__fixtures__/block-text/non-text.json" with { type: "json" };
import plain from "./__fixtures__/block-text/plain.json" with { type: "json" };
import styledDeltaRuns from "./__fixtures__/block-text/styled-delta-runs.json" with { type: "json" };
import table from "./__fixtures__/block-text/table.json" with { type: "json" };
import { type FlatBlock, type YXmlLike, flattenBlocks, fromOffset, quoteForDisplay, toOffset, truncateQuote } from "./block-text.ts";

interface TreeNode {
  nodeName?: string;
  attributes?: Record<string, string | undefined>;
  children?: TreeNode[];
  delta?: unknown[];
}
interface Fixture {
  tree: TreeNode;
  expected: unknown;
}

// Append-only: every new block-text fixture joins this list.
const fixtures: [string, Fixture][] = [
  ["emoji", emoji],
  ["hard-break", hardBreak],
  ["mentions", mentions],
  ["nested-children", nestedChildren],
  ["non-text", nonText],
  ["plain", plain],
  ["styled-delta-runs", styledDeltaRuns],
  ["table", table],
];

function toXml(node: TreeNode): YXmlLike {
  if (node.delta) return { toDelta: () => node.delta };
  const children = (node.children ?? []).map(toXml);
  return { nodeName: node.nodeName, getAttribute: (name) => node.attributes?.[name], toArray: () => children };
}

const shape = (blocks: FlatBlock[]) =>
  blocks.map(({ blockId, text, runs, content, cell }) => ({
    blockId,
    cell,
    text,
    nonText: content === null,
    runs: runs.map(({ start, length, kind, refIndex }) => ({ start, length, kind, refIndex })),
  }));

describe("flattenBlocks", () => {
  it.each(fixtures)("%s", (_name, fixture) => {
    const blocks = flattenBlocks(toXml(fixture.tree));
    expect(shape(blocks)).toEqual(fixture.expected);
    expect(blocks.map((block) => block.index)).toEqual(blocks.map((_, i) => i));
  });

  it.each(fixtures)("round-trips every offset of %s", (_name, fixture) => {
    for (const block of flattenBlocks(toXml(fixture.tree))) {
      if (!block.content) {
        expect(fromOffset(block, 0, "start")).toBeNull();
        continue;
      }
      for (let offset = 0; offset <= block.text.length; offset++) {
        for (const side of ["start", "end"] as const) {
          const position = fromOffset(block, offset, side);
          expect(position && toOffset(block, position.type, position.index)).toBe(offset);
        }
      }
    }
  });

  it("picks the following run at a boundary for start and the preceding one for end", () => {
    for (const name of ["mentions", "hard-break"]) {
      const fixture = fixtures.find(([key]) => key === name)?.[1];
      const [block] = flattenBlocks(toXml(fixture?.tree ?? {}));
      if (!block) throw new Error("missing fixture");
      const [before, atom, after] = block.runs;
      // Before and after the atom or break.
      expect(fromOffset(block, 3, "start")).toEqual({ type: atom?.ref, index: 1 });
      expect(fromOffset(block, 3, "end")).toEqual({ type: before?.ref, index: 3 });
      expect(fromOffset(block, 4, "start")).toEqual({ type: after?.ref, index: 0 });
      expect(fromOffset(block, 4, "end")).toEqual({ type: atom?.ref, index: 2 });
    }
  });

  it("reports unmapped types and out-of-range offsets as null", () => {
    const [block] = flattenBlocks(toXml(fixtures[0]?.[1].tree ?? {}));
    if (!block) throw new Error("missing fixture");
    expect(toOffset(block, {}, 0)).toBeNull();
    expect(fromOffset(block, block.text.length + 1, "end")).toBeNull();
  });

  // The Record makes a new BLOCK_TYPES entry fail the type check until it is classified here.
  const nonTextByType: Record<BlockType, boolean> = {
    paragraph: false,
    heading: false,
    quote: false,
    bulletListItem: false,
    numberedListItem: false,
    checkListItem: false,
    toggleListItem: false,
    codeBlock: false,
    divider: true,
    table: true,
    image: true,
    file: true,
    databaseView: true,
    callout: false,
  };

  it.each([...BLOCK_TYPES.map((type) => [type, nonTextByType[type]] as const), ["unknownBlock", true] as const])(
    "classifies %s (non-text: %s)",
    (nodeName, nonText) => {
      const content = { nodeName, children: [] };
      const container = { nodeName: "blockContainer", attributes: { id: "b" }, children: [content] };
      const [block] = flattenBlocks(toXml({ children: [container] }));
      expect(block?.content === null).toBe(nonText);
    },
  );

  it("reads each table cell as its own text under the table's block id", () => {
    const cell = (text: string) => ({ nodeName: "tableCell", children: [{ nodeName: "tableParagraph", children: [{ delta: [{ insert: text }] }] }] });
    const table = { nodeName: "table", children: [{ nodeName: "tableRow", children: [cell("one"), cell("two")] }] };
    const blocks = flattenBlocks(toXml({ children: [{ nodeName: "blockContainer", attributes: { id: "t" }, children: [table] }] }));
    expect(blocks.map((block) => [block.blockId, block.index, block.text, block.cell])).toEqual([
      ["t", 0, "", undefined],
      ["t", 1, "one", 0],
      ["t", 2, "two", 1],
    ]);
  });

  it("shows atoms and breaks readably", () => {
    expect(quoteForDisplay("a ￼ b")).toBe("a @… b");
  });

  it("never splits a surrogate pair when truncating a quote", () => {
    // One emoji straddles index 240 from the start, the other index 240 from the end.
    const text = `${"a".repeat(239)}😀${"b".repeat(100)}😀${"c".repeat(239)}`;
    expect(truncateQuote(text)).toEqual({ quote: `${"a".repeat(239)}…${"c".repeat(239)}`, quoteTruncated: true });
    expect(truncateQuote("x".repeat(500))).toEqual({ quote: "x".repeat(500) });
  });
});
