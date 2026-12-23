import { BlockNoteEditor } from "@blocknote/core";
import type { Transaction } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { NO_GROUP, changeOf, nextGroup } from "./undoGroups.ts";

const typing = { structural: false, wordStart: false };

describe("nextGroup", () => {
  it.each([
    ["a structural change", 100, { change: { structural: true, wordStart: false }, stop: true }],
    ["a new word in a young group", 900, { change: { structural: false, wordStart: true }, stop: false }],
    ["a new word in a group of 1 s", 1_000, { change: { structural: false, wordStart: true }, stop: true }],
    ["a letter in a group under 3 s", 2_900, { change: typing, stop: false }],
    ["a letter in a group of 3 s", 3_000, { change: typing, stop: true }],
  ])("%s", (_name, now, { change, stop }) => {
    const group = { startedAt: 0, changedAt: now - 50 };
    expect(nextGroup(group, { now, ...change }).stop).toBe(stop);
  });

  it("restarts the age after a pause the UndoManager splits by itself", () => {
    expect(nextGroup({ startedAt: 0, changedAt: 0 }, { now: 800, ...typing }).group.startedAt).toBe(800);
  });
});

describe("grouped Y.UndoManager steps", () => {
  it("undoes at most one block of four typed with 50 ms gaps", () => {
    const doc = new Y.Doc();
    const blocks = doc.getArray<Y.Text>("blocks");
    // The harness has no real clock gaps, so Yjs alone would merge everything.
    const undo = new Y.UndoManager(blocks, { captureTimeout: 60_000 });
    let group = NO_GROUP;
    let now = 0;
    const edit = (structural: boolean, change: () => void): void => {
      now += 50;
      const next = nextGroup(group, { now, structural, wordStart: false });
      group = next.group;
      if (next.stop) undo.stopCapturing();
      doc.transact(change);
    };
    const words = ["one", "two", "three", "four"];
    for (const word of words) {
      edit(true, () => blocks.push([new Y.Text()]));
      for (const letter of word) edit(false, () => blocks.get(blocks.length - 1).insert(blocks.get(blocks.length - 1).length, letter));
    }
    for (let left = words.length - 1; left >= 0; left -= 1) {
      undo.undo();
      expect(blocks.map(String)).toEqual(words.slice(0, left));
    }
    words.forEach(() => undo.redo());
    expect(blocks.map(String)).toEqual(words);
  });
});

describe("changeOf", () => {
  /** Runs `change` on a real editor, with the caret at the end of the first block, and classifies it. */
  function classify(text: string, change: (editor: BlockNoteEditor) => void): ReturnType<typeof changeOf> {
    const editor = BlockNoteEditor.create({
      initialContent: [
        { id: "a", type: "paragraph", content: "above" },
        { id: "b", type: "paragraph", content: text },
      ],
    });
    editor.setTextCursorPosition("b", "end");
    const before = editor.prosemirrorState;
    const transactions: Transaction[] = [];
    editor._tiptapEditor.on("transaction", ({ transaction }) => transactions.push(transaction));
    change(editor);
    return changeOf(before, editor.prosemirrorState, transactions);
  }

  const typed = (text: string) => (editor: BlockNoteEditor) => editor.transact((tr) => void tr.insertText(text));
  const structural = { tracked: true, structural: true, wordStart: false };
  const letter = { tracked: true, structural: false, wordStart: false };

  it.each<[string, { text: string; change: (editor: BlockNoteEditor) => void; expected: ReturnType<typeof changeOf> }]>([
    ["a split block", { text: "word", change: (e) => e.transact((tr) => void tr.split(tr.selection.from, 2)), expected: structural }],
    ["a nested block", { text: "word", change: (e) => e.nestBlock(), expected: structural }],
    ["a turn into heading", { text: "word", change: (e) => void e.updateBlock("b", { type: "heading" }), expected: structural }],
    ["a letter", { text: "word", change: typed("s"), expected: letter }],
    ["a letter after a space", { text: "word ", change: typed("s"), expected: { tracked: true, structural: false, wordStart: true } }],
    [
      "an untracked change",
      {
        text: "word ",
        change: (e) => e.transact((tr) => void tr.setMeta("addToHistory", false).insertText("s")),
        expected: { tracked: false, structural: false, wordStart: false },
      },
    ],
    [
      "a change applied from the Y.Doc",
      {
        text: "word ",
        change: (e) => e.transact((tr) => void tr.setMeta("y-sync$", { isChangeOrigin: true }).insertText("s")),
        expected: { tracked: false, structural: false, wordStart: false },
      },
    ],
  ])("%s", (_name, { text, change, expected }) => {
    expect(classify(text, change)).toEqual(expected);
  });
});
