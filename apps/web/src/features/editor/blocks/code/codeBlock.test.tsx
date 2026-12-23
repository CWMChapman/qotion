// @vitest-environment jsdom
import { BlockNoteEditor, BlockNoteSchema } from "@blocknote/core";
import { BlockNoteViewRaw } from "@blocknote/react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { codeBlock } from "./codeBlock.ts";

setupDom();

const picker = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Code language" });

describe("code block language picker", () => {
  it("follows the editor between read-only and writable", async () => {
    const editor = BlockNoteEditor.create({
      schema: BlockNoteSchema.create({ blockSpecs: { codeBlock } }),
      initialContent: [{ type: "codeBlock", content: "x" }],
    });
    const view = render(<BlockNoteViewRaw editor={editor} editable={false} />);
    await waitFor(() => expect(picker().disabled).toBe(true));
    view.rerender(<BlockNoteViewRaw editor={editor} editable />);
    await waitFor(() => expect(picker().disabled).toBe(false));
    view.rerender(<BlockNoteViewRaw editor={editor} editable={false} />);
    await waitFor(() => expect(picker().disabled).toBe(true));
    // The page turns read-only under an enabled picker: a pick snaps back to the stored language.
    view.rerender(<BlockNoteViewRaw editor={editor} editable />);
    await waitFor(() => expect(picker().disabled).toBe(false));
    act(() => void (editor.isEditable = false));
    fireEvent.change(picker(), { target: { value: "javascript" } });
    expect(picker().value).toBe("text");
  });
});
