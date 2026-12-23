// @vitest-environment jsdom
import { flattenBlocks, type FlatBlock } from "@tn/core/domain";
import { DOC_FRAGMENT } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { setupDom } from "../../../../test/dom.ts";
import { readDocText, resolveAnchor, type Resolution } from "./resolve.ts";
import { fork, openEditor, paragraphs, seedDoc } from "./test-editor.ts";

setupDom();

interface Fixture {
  blocks: unknown[];
  expected: { text: string }[];
}

// The core fixtures, so a change in how the web builds the Y tree fails here.
const fixtures = Object.entries(
  import.meta.glob<Fixture>("../../../../../../../packages/core/src/domain/comments/__fixtures__/block-text/*.json", {
    eager: true,
    import: "default",
  }),
).map(([path, fixture]): [string, Fixture] => [path.slice(path.lastIndexOf("/") + 1, -".json".length), fixture]);

const shape = (blocks: FlatBlock[]) =>
  blocks.map(({ blockId, text, runs, content, cell }) => ({
    blockId,
    cell,
    text,
    nonText: content === null,
    runs: runs.map(({ start, length, kind, refIndex }) => ({ start, length, kind, refIndex })),
  }));

const covered = (resolution: Resolution) => (resolution.state === "ok" ? resolution.text : resolution.state);

describe("flattener parity with a web-built Y doc", () => {
  it("finds the core fixtures", () => expect(fixtures.length).toBeGreaterThanOrEqual(7));

  it.each(fixtures)("%s", (_name, fixture) => {
    expect(shape(flattenBlocks(seedDoc(fixture.blocks).getXmlFragment(DOC_FRAGMENT)))).toEqual(fixture.expected);
  });

  it.each(fixtures.filter(([name]) => name === "mentions" || name === "hard-break"))("quotes a range across %s", async (_name, fixture) => {
    const web = await openEditor(seedDoc(fixture.blocks));
    const text = fixture.expected[0]?.text ?? "";
    const anchor = web.select(web.pos("p1", 1), web.pos("p1", text.length - 1));
    expect(anchor).toMatchObject({ kind: "range", quote: text.slice(1, -1) });
    expect(anchor && web.resolve(anchor)).toMatchObject({ from: web.pos("p1", 1), to: web.pos("p1", text.length - 1) });
  });
});

describe("resolving a range", () => {
  it("follows inserts before and inside, and does not grow at either edge", async () => {
    const web = await openEditor(paragraphs(["a", "one two three"]));
    const anchor = web.anchorOn("a", "two");
    web.insert(web.pos("a", 0), "zero ");
    expect(covered(web.resolve(anchor))).toBe("two");
    web.insert(web.find("a", "two") + 1, "X");
    expect(covered(web.resolve(anchor))).toBe("tXwo");
    web.insert(web.find("a", "tXwo"), "<");
    web.insert(web.find("a", "tXwo") + 4, ">");
    expect(covered(web.resolve(anchor))).toBe("tXwo");
  });

  it("does not grow when typing right after a range at the end of a block", async () => {
    const web = await openEditor(paragraphs(["a", "the end"]));
    const anchor = web.anchorOn("a", "end");
    web.insert(web.pos("a", 7), " more");
    expect(covered(web.resolve(anchor))).toBe("end");
  });

  it("spans blocks, including nested ones, and skips an untouched edge block", async () => {
    const doc = seedDoc([
      { id: "a", type: "bulletListItem", content: "parent", children: [{ id: "c", type: "bulletListItem", content: "child" }] },
      { id: "b", type: "paragraph", content: "after" },
    ]);
    const web = await openEditor(doc);
    const anchor = web.select(web.pos("a", 3), web.pos("b", 2));
    expect(anchor).toMatchObject({ kind: "range", blockId: "a", endBlockId: "b", quote: "ent\nchild\naf" });
    expect(anchor && covered(web.resolve(anchor))).toBe("ent\nchild\naf");
    expect(web.select(web.pos("a", 6), web.pos("c", 5))).toMatchObject({ blockId: "c", quote: "child" });
  });

  it("falls back to a block anchor for a caret or a non-text block", async () => {
    const web = await openEditor(seedDoc([{ id: "d", type: "divider" }, { id: "p", type: "paragraph", content: "x" }]));
    expect(web.select(web.pos("p", 1), web.pos("p", 1))).toEqual({ v: 1, kind: "block", blockId: "p" });
    const divider = web.block("d");
    const anchor = web.select(divider.nodeFrom, divider.nodeTo);
    expect(anchor).toEqual({ v: 1, kind: "block", blockId: "d" });
    expect(anchor && web.resolve(anchor)).toMatchObject({ node: true, from: divider.nodeFrom, to: divider.nodeTo });
  });

  it("truncates a long quote", async () => {
    const web = await openEditor(paragraphs(["a", "x".repeat(300) + "y".repeat(300)]));
    const anchor = web.select(web.pos("a", 0), web.pos("a", 600));
    expect(anchor).toMatchObject({ quote: `${"x".repeat(240)}…${"y".repeat(240)}`, quoteTruncated: true });
  });
});

describe("block anchors and broken positions", () => {
  it("resolves a block anchor to its content, and reports a missing block", async () => {
    const web = await openEditor(paragraphs(["a", "alpha"], ["b", "beta"]));
    const anchor = { v: 1, kind: "block", blockId: "b" } as const;
    expect(web.resolve(anchor)).toMatchObject({ from: web.pos("b", 0), to: web.pos("b", 4), node: false });
    expect(web.resolve({ ...anchor, blockId: "zz" })).toMatchObject({ state: "orphan", reason: "block-missing" });
  });

  it("is pending before the first sync and while the Y update has not arrived", async () => {
    const doc = paragraphs(["a", "hello"]);
    const late = fork(doc);
    const web = await openEditor(doc);
    web.insert(web.pos("a", 5), " brave new");
    const anchor = web.anchorOn("a", "brave");
    const other = await openEditor(late);
    expect(other.resolve(anchor)).toEqual({ state: "pending" });
    expect(resolveAnchor(anchor, { text: readDocText(late), pmDoc: other.view.state.doc, ready: false })).toEqual({
      state: "pending",
    });
    Y.applyUpdate(late, Y.encodeStateAsUpdate(doc));
    expect(covered(other.resolve(anchor))).toBe("brave");
  });

  it.each([true, false])("answers gone for a deleted block (gc: %s)", async (gc) => {
    const doc = paragraphs(["a", "first"], ["b", "second"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("b", "second");
    doc.gc = gc;
    web.editor.removeBlocks(["b"]);
    expect(web.resolve(anchor)).toMatchObject({ state: "orphan", reason: "gone" });
  });

  it("answers gone for a position on a type no block maps", async () => {
    const doc = paragraphs(["a", "alpha"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("a", "alpha");
    const fragment = doc.getXmlFragment(DOC_FRAGMENT);
    for (const type of [fragment, fragment.get(0)]) {
      if (!(type instanceof Y.XmlFragment)) throw new Error("no type");
      const position = Y.createRelativePositionFromTypeIndex(type, 0);
      const b64 = Buffer.from(Y.encodeRelativePosition(position)).toString("base64url");
      expect(web.resolve({ ...anchor, start: { fmt: "y13", b64 } })).toMatchObject({ state: "orphan", reason: "gone" });
    }
  });

  it("answers invalid for bad bytes and for another root type", async () => {
    const doc = paragraphs(["a", "alpha"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("a", "alpha");
    const foreign = Y.createRelativePositionFromTypeIndex(doc.getXmlFragment("other"), 0);
    const b64 = Buffer.from(Y.encodeRelativePosition(foreign)).toString("base64url");
    for (const start of [{ fmt: "y13", b64 }, { fmt: "y13", b64: "____" }] as const) {
      expect(web.resolve({ ...anchor, start })).toMatchObject({ state: "orphan", reason: "invalid" });
    }
  });
});

describe("table cells", () => {
  const table = () =>
    seedDoc([
      { id: "t", type: "table", content: { type: "tableContent", rows: [{ cells: ["alpha bravo", "charlie delta"] }] } },
    ]);

  it("anchors words in a cell, and words across cells, to that text only", async () => {
    const { block, select, resolve } = await openEditor(table());
    const [first, second] = block("t").cells;
    if (!first || !second) throw new Error("no cells");

    const inCell = select(second.start + 8, second.end);
    if (inCell?.kind !== "range") throw new Error("no range");
    expect(inCell).toMatchObject({ blockId: "t", quote: "delta" });
    expect(resolve(inCell)).toMatchObject({ state: "ok", from: second.start + 8, to: second.end, node: false, text: "delta" });

    const across = select(first.start + 6, second.start + 7);
    if (across?.kind !== "range") throw new Error("no range");
    expect(across.quote).toBe("bravo\ncharlie");
    expect(across).not.toHaveProperty("endBlockId");
    expect(resolve(across)).toMatchObject({ state: "ok", from: first.start + 6, to: second.start + 7 });
  });

  it("still tints the whole table for a block anchor", async () => {
    const { block, resolve } = await openEditor(table());
    expect(resolve({ v: 1, kind: "block", blockId: "t" })).toMatchObject({ state: "ok", node: true, from: block("t").nodeFrom });
  });
});
