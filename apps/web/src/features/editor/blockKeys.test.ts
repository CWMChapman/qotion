// @vitest-environment jsdom
import { BlockNoteEditor, type PartialBlock } from "@blocknote/core";
import { afterEach, describe, expect, it } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { editorSchema } from "./schema.ts";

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

/** Runs the key through the editor's own plugin order, as a real key press would. */
function press(editor: ReturnType<typeof open>, key: string): void {
  const view = editor.prosemirrorView;
  // jsdom is not a Mac, so "Mod" is Ctrl.
  const event = new KeyboardEvent("keydown", { key, ctrlKey: true, altKey: key === "0" });
  view.someProp("handleKeyDown", (handle) => handle(view, event));
}

const shape = (editor: ReturnType<typeof open>) =>
  editor.document.map((block) => [block.type, (block.content as Array<{ text: string }>)[0]?.text]);

describe("block keys", () => {
  it("Mod-Enter flips the to-do under the caret", () => {
    const editor = open([{ type: "checkListItem", content: "milk" }]);
    editor.setTextCursorPosition(editor.document[0]!, "end");
    press(editor, "Enter");
    expect(editor.document[0]!.props).toMatchObject({ checked: true });
    press(editor, "Enter");
    expect(editor.document[0]!.props).toMatchObject({ checked: false });
  });

  it("Mod-Alt-0 turns a code block into one paragraph per line", () => {
    const editor = open([{ type: "codeBlock", content: "abc\ndef" }]);
    editor.setTextCursorPosition(editor.document[0]!, "end");
    press(editor, "0");
    expect(shape(editor)).toEqual([
      ["paragraph", "abc"],
      ["paragraph", "def"],
    ]);
  });

  it("Mod-Enter opens the toggle under the caret, never one nested in another block", () => {
    const child: PartialBlock = { type: "toggleListItem", content: "child" };
    const editor = open([{ type: "paragraph", content: "parent", children: [child] }]);
    const expanded = () => editor.prosemirrorView.dom.querySelector(".bn-toggle-button")?.getAttribute("aria-expanded");
    editor.setTextCursorPosition(editor.document[0]!, "end");
    press(editor, "Enter");
    expect(expanded()).toBe("false");
    editor.setTextCursorPosition(editor.document[0]!.children[0]!, "end");
    press(editor, "Enter");
    expect(expanded()).toBe("true");
  });
});
