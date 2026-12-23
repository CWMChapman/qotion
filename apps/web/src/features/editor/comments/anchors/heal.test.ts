// @vitest-environment jsdom
import { DOC_FRAGMENT, ThreadId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { setupDom } from "../../../../test/dom.ts";
import { createHealRefusals, findHeal, healBatch, healDelayMs, isHealLeader, needsHeal } from "./heal.ts";
import { readDocText, type RangeAnchor } from "./resolve.ts";
import { fork, openEditor, paragraphs } from "./test-editor.ts";

setupDom();

type Web = Awaited<ReturnType<typeof openEditor>>;

/** The anchor moved to where the rule puts it, or null. */
function healed(doc: Y.Doc, anchor: RangeAnchor): RangeAnchor | null {
  const positions = findHeal(anchor, readDocText(doc));
  return positions ? { ...anchor, ...positions } : null;
}

const covered = (web: Web, anchor: RangeAnchor | null) => {
  const resolution = anchor && web.resolve(anchor);
  return resolution?.state === "ok" ? resolution.text : resolution;
};

const LONG = "a sentence worth moving";

function undoable(doc: Y.Doc) {
  // The editor writes with its sync plugin as the origin; track every origin.
  const undo = new Y.UndoManager(doc.getXmlFragment(DOC_FRAGMENT), { captureTimeout: 0 });
  doc.on("beforeTransaction", (transaction: Y.Transaction) => undo.addTrackedOrigin(transaction.origin));
  return undo;
}

describe("delete and undo", () => {
  async function deleted() {
    const doc = paragraphs(["a", "keep the words here"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("a", "the words");
    const before = fork(doc);
    const undo = undoable(doc);
    web.remove(web.find("a", "the words"), web.find("a", " here"));
    expect(web.resolve(anchor)).toMatchObject({ state: "orphan", reason: "collapsed" });
    undo.undo();
    return { doc, web, anchor, before };
  }

  it("restores the range on the undoing doc, and still heals the stored anchor for everyone else", async () => {
    const { doc, web, anchor } = await deleted();
    expect(covered(web, anchor)).toBe("the words");
    expect(needsHeal(anchor, readDocText(doc))).toBe(true);
    const next = healed(doc, anchor);
    expect(covered(web, next)).toBe("the words");
    expect(next && needsHeal(next, readDocText(doc))).toBe(false);
  });

  it("heals after a reload", async () => {
    const { doc, anchor } = await deleted();
    const reloadedDoc = fork(doc);
    const reloaded = await openEditor(reloadedDoc);
    expect(needsHeal(anchor, readDocText(reloadedDoc))).toBe(true);
    expect(covered(reloaded, healed(reloadedDoc, anchor))).toBe("the words");
  });

  it("heals on a second doc that receives the undo", async () => {
    const { doc, anchor, before } = await deleted();
    const other = await openEditor(before);
    Y.applyUpdate(before, Y.encodeStateAsUpdate(doc));
    expect(needsHeal(anchor, readDocText(before))).toBe(true);
    expect(covered(other, healed(before, anchor))).toBe("the words");
  });
});

describe("healing after an edit", () => {
  it("heals a split inside the range across both blocks", async () => {
    const doc = paragraphs(["a", "one two three four"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("a", "two three");
    web.view.dispatch(web.view.state.tr.split(web.find("a", " three"), 2));
    expect(covered(web, anchor)).toBe("two");
    const next = healed(doc, anchor);
    expect(covered(web, next)).toBe("two\n three");
    if (!next) throw new Error("not healed");
    expect(needsHeal(next, readDocText(doc))).toBe(false);
  });

  it("heals a merge", async () => {
    const doc = paragraphs(["a", "alpha "], ["b", "the merged words"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("b", "merged words");
    web.remove(web.pos("a", 6), web.pos("b", 0));
    expect(covered(web, healed(doc, anchor))).toBe("merged words");
  });

  it("heals a long quote pasted elsewhere", async () => {
    const doc = paragraphs(["a", LONG], ["b", "x"], ["c", "y"], ["d", "z"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("a", LONG);
    web.remove(web.pos("a", 0), web.pos("a", LONG.length));
    web.insert(web.pos("d", 1), LONG);
    expect(covered(web, healed(doc, anchor))).toBe(LONG);
  });

  it("leaves a short quote orphaned when the same word exists elsewhere, or twice nearby", async () => {
    const doc = paragraphs(["a", "TODO"], ["b", "x"], ["c", "y"], ["d", "TODO"]);
    const web = await openEditor(doc);
    const anchor = web.anchorOn("a", "TODO");
    web.remove(web.pos("a", 0), web.pos("a", 4));
    expect(healed(doc, anchor)).toBeNull();
    web.insert(web.pos("b", 1), " TODO TODO");
    expect(healed(doc, anchor)).toBeNull();
  });

  it("never heals a truncated quote", async () => {
    const doc = paragraphs(["a", "q".repeat(600)], ["b", ""]);
    const web = await openEditor(doc);
    const anchor = web.select(web.pos("a", 0), web.pos("a", 600));
    if (anchor?.kind !== "range") throw new Error("no range");
    web.remove(web.pos("a", 0), web.pos("a", 600));
    expect(needsHeal(anchor, readDocText(doc))).toBe(false);
  });
});

describe("healing across blocks", () => {
  it("heals a two-block range after both blocks move", async () => {
    const doc = paragraphs(["a", "the first moving line"], ["b", "and the second one"], ["c", "x"], ["d", "y"]);
    const web = await openEditor(doc);
    const anchor = web.select(web.pos("a", 4), web.pos("b", 14));
    if (anchor?.kind !== "range") throw new Error("no range");
    web.editor.insertBlocks(
      [
        { id: "e", type: "paragraph", content: "the first moving line" },
        { id: "f", type: "paragraph", content: "and the second one" },
      ],
      "d",
      "after",
    );
    web.editor.removeBlocks(["a", "b"]);
    const next = healed(doc, anchor);
    expect(covered(web, next)).toBe("first moving line\nand the second");
    expect(next && web.resolve(next)).toMatchObject({ blockId: "e", seeds: ["e", "f"] });
  });
});

describe("who sends", () => {
  it("lets the lowest user id go first and others after a fallback delay", () => {
    expect(isHealLeader("u1", ["u2", "u1"])).toBe(true);
    expect(isHealLeader("u2", ["u2", "u1"])).toBe(false);
    expect([healDelayMs(true, 0), healDelayMs(true, 0.999)]).toEqual([2_000, 3_998]);
    expect([healDelayMs(false, 0), healDelayMs(false, 0.999)]).toEqual([20_000, 24_995]);
  });

  it("holds back a refused item until its positions or version change, and caps a batch", () => {
    const position = { fmt: "y13", b64: "AAAA" } as const;
    const items = Array.from({ length: 101 }, (_, i) => ({
      threadId: ThreadId.parse(`01950000-0000-7000-8000-${String(i).padStart(12, "0")}`),
      version: 0,
      start: position,
      end: position,
    }));
    const [first, second] = items;
    if (!first || !second) throw new Error("no items");
    const refusals = createHealRefusals();
    expect(healBatch(items, refusals)).toHaveLength(100);
    refusals.refuse(first);
    // The same item, rebuilt after an unrelated edit, stays suppressed.
    expect(healBatch([{ ...first }, second], refusals)).toEqual([second]);
    const moved = { ...first, end: { fmt: "y13", b64: "BBBB" } as const };
    for (const changed of [moved, { ...first, version: 1 }]) expect(healBatch([changed], refusals)).toEqual([changed]);
  });
});
