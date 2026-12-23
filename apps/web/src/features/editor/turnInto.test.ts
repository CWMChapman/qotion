// @vitest-environment jsdom
import { BlockNoteEditor, type PartialBlock } from "@blocknote/core";
import { afterEach, describe, expect, it } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { editorSchema } from "./schema.ts";
import { applyTurnInto } from "./turnInto.ts";

setupDom();

const mounted: Array<() => void> = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));

function open(blocks: PartialBlock[]) {
  const editor = BlockNoteEditor.create({ schema: editorSchema, initialContent: blocks as never });
  const host = document.body.appendChild(document.createElement("div"));
  editor.mount(host);
  mounted.push(() => {
    editor.unmount();
    host.remove();
  });
  return editor;
}

type Shape = { type: string; content?: unknown; children: Shape[] };
const shape = (blocks: Shape[]): unknown[] =>
  blocks.map(({ type, content, children }) => {
    const text = (content as Array<{ text: string }> | undefined)?.map((part) => part.text).join("");
    return children.length === 0 ? [type, text] : [type, text, shape(children)];
  });
const doc = (editor: ReturnType<typeof open>) => shape(editor.document as unknown as Shape[]);

const nested: PartialBlock[] = [
  { id: "a", type: "bulletListItem", content: "parent", children: [{ id: "b", type: "bulletListItem", content: "child" }] },
];

describe("applyTurnInto", () => {
  it("lifts the children out for a heading, keeps them for a list, and keeps ids and the caret", () => {
    const editor = open(nested);
    editor.setTextCursorPosition("a", "end");
    const caret = editor.prosemirrorState.selection.$from.parentOffset;
    applyTurnInto(editor, [{ id: "a" }], { type: "numberedListItem" });
    expect(doc(editor)).toEqual([["numberedListItem", "parent", [["bulletListItem", "child"]]]]);
    applyTurnInto(editor, [{ id: "a" }], { type: "heading", props: { level: 1, isToggleable: false } });
    expect(doc(editor).slice(0, 2)).toEqual([
      ["heading", "parent"],
      ["bulletListItem", "child"],
    ]);
    expect(editor.document.slice(0, 2).map((block) => block.id)).toEqual(["a", "b"]);
    expect(editor.getTextCursorPosition().block.id).toBe("a");
    expect(editor.prosemirrorState.selection.$from.parentOffset).toBe(caret);
  });

  it("drops marks into code and splits code back into lines", () => {
    const editor = open([{ id: "a", type: "paragraph", content: [{ type: "text", text: "ab", styles: { bold: true } }] }]);
    applyTurnInto(editor, [{ id: "a" }], { type: "codeBlock" });
    expect(editor.document[0]!.content).toEqual([{ type: "text", text: "ab", styles: {} }]);
    editor.updateBlock("a", { content: "ab\ncd" });
    editor.setTextCursorPosition("a", "end");
    applyTurnInto(editor, [{ id: "a" }], { type: "paragraph" });
    expect(doc(editor).slice(0, 2)).toEqual([
      ["paragraph", "ab"],
      ["paragraph", "cd"],
    ]);
    expect(editor.document[0]!.id).toBe("a");
    expect(editor.getTextCursorPosition().block.id).toBe(editor.document[1]!.id);
  });

  it("converts several blocks, keeping colours, and skips what has no text", () => {
    const editor = open([
      { id: "a", type: "paragraph", content: "one", props: { textColor: "red" } },
      { id: "t", type: "table", content: { type: "tableContent", rows: [{ cells: ["x"] }] } },
      { id: "c", type: "paragraph", content: "two" },
    ]);
    applyTurnInto(editor, [{ id: "a" }, { id: "t" }, { id: "c" }], { type: "quote" });
    expect(editor.document.slice(0, 3).map((block) => block.type)).toEqual(["quote", "table", "quote"]);
    expect(editor.document[0]!.props).toMatchObject({ textColor: "red" });
  });

  it.each([
    { from: "paragraph", color: "default", to: "callout", want: "gray" },
    { from: "callout", color: "gray", to: "paragraph", want: "default" },
    { from: "callout", color: "red", to: "paragraph", want: "red" },
  ])("$from with a $color background to $to gets $want", ({ from, color, to, want }) => {
    const editor = open([{ id: "a", type: from, content: "x", props: { backgroundColor: color } } as PartialBlock]);
    applyTurnInto(editor, [{ id: "a" }], { type: to });
    expect(editor.document[0]).toMatchObject({ type: to, props: { backgroundColor: want } });
  });

  it("keeps colour and alignment from a heading to a quote", () => {
    const editor = open([{ id: "a", type: "heading", content: "x", props: { textColor: "red", textAlignment: "center" } }]);
    const before: Record<string, unknown> = editor.document[0]!.props;
    applyTurnInto(editor, [{ id: "a" }], { type: "quote" });
    const kept = Object.keys(editor.schema.blockSchema["quote"].propSchema).filter((key) => key === "textColor" || key === "textAlignment");
    expect(kept).toContain("textColor");
    expect(editor.document[0]).toMatchObject({ type: "quote", props: Object.fromEntries(kept.map((key) => [key, before[key]])) });
  });
});
