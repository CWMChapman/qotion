// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { openEditor, paragraphs } from "./comments/anchors/test-editor.ts";
import { MobileEditorBar } from "./MobileEditorBar.tsx";

const held = vi.hoisted(() => ({ editor: null as unknown }));

vi.mock("@blocknote/react", async (original) => ({
  ...(await original<object>()),
  useBlockNoteEditor: () => held.editor,
  useEditorState: ({ selector }: { selector: () => unknown }) => selector(),
}));

setupDom();

async function openBar() {
  const opened = await openEditor(paragraphs(["b1", "hello brave world"]));
  held.editor = opened.editor;
  const onCommentBlock = vi.fn();
  const onCommentRange = vi.fn();
  const select = async (from: number, to: number) => {
    // jsdom focuses a contenteditable only when it has a tab index.
    opened.view.dom.tabIndex = 0;
    opened.view.dom.focus();
    opened.editor._tiptapEditor.commands.setTextSelection({ from, to });
    render(<MobileEditorBar onCommentBlock={onCommentBlock} onCommentRange={onCommentRange} pagePath={undefined} />);
    // The bar shows after a timer that checks where the focus settled.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));
  };
  return { ...opened, select, onCommentBlock, onCommentRange };
}

describe("MobileEditorBar comment", () => {
  it("makes a range comment of the selected text", async () => {
    const { select, find, onCommentRange, onCommentBlock } = await openBar();
    const from = find("b1", "brave");
    await select(from, from + "brave".length);
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(onCommentRange).toHaveBeenCalledWith(expect.objectContaining({ kind: "range", quote: "brave", blockId: "b1" }));
    expect(onCommentBlock).not.toHaveBeenCalled();
  });

  it("keeps the words selected at the press when the tap drops the selection", async () => {
    const { select, find, pos, editor, onCommentRange, onCommentBlock } = await openBar();
    const from = find("b1", "brave");
    await select(from, from + "brave".length);
    const button = screen.getByRole("button", { name: "Comment" });
    fireEvent.pointerDown(button);
    act(() => void editor._tiptapEditor.commands.setTextSelection(pos("b1", 2)));
    fireEvent.click(button);
    expect(onCommentRange).toHaveBeenCalledWith(expect.objectContaining({ kind: "range", quote: "brave" }));
    expect(onCommentBlock).not.toHaveBeenCalled();
  });

  it("comments on the caret's block when nothing is selected", async () => {
    const { select, pos, onCommentRange, onCommentBlock } = await openBar();
    await select(pos("b1", 2), pos("b1", 2));
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(onCommentBlock).toHaveBeenCalledWith("b1");
    expect(onCommentRange).not.toHaveBeenCalled();
  });
});
