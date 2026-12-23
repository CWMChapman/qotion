// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { useFocusReturn } from "./useFocusReturn.ts";

setupDom();

function Harness({ active }: { active: boolean }): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);
  const skipReturn = useFocusReturn(active, inputRef);
  return (
    <>
      <div data-testid="editor" contentEditable suppressContentEditableWarning tabIndex={0}>
        hello world
      </div>
      {/* Like the palette, the input leaves the DOM on close; React would otherwise refocus it. */}
      {active && <input aria-label="query" ref={inputRef} />}
      <button type="button" onClick={skipReturn}>
        skip
      </button>
    </>
  );
}

/** Renders the harness with the caret at `offset` in the focused editor, then opens it. */
function openFromEditor(offset: number) {
  const view = render(<Harness active={false} />);
  const editor = screen.getByTestId("editor");
  // jsdom does not implement isContentEditable.
  Object.defineProperty(editor, "isContentEditable", { value: true });
  editor.focus();
  expect(document.activeElement).toBe(editor);
  window.getSelection()?.collapse(editor.firstChild, offset);
  view.rerender(<Harness active />);
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "query" }));
  window.getSelection()?.removeAllRanges();
  return { view, editor };
}

describe("useFocusReturn", () => {
  it("gives focus and the caret back to the editor", () => {
    const { view, editor } = openFromEditor(4);
    view.rerender(<Harness active={false} />);
    expect(document.activeElement).toBe(editor);
    const selection = window.getSelection();
    expect(selection?.anchorNode).toBe(editor.firstChild);
    expect(selection?.anchorOffset).toBe(4);
    expect(selection?.isCollapsed).toBe(true);
  });

  it("leaves focus alone when the close leads elsewhere", () => {
    const { view, editor } = openFromEditor(4);
    fireEvent.click(screen.getByRole("button", { name: "skip" }));
    view.rerender(<Harness active={false} />);
    expect(document.activeElement).not.toBe(editor);
  });
});
