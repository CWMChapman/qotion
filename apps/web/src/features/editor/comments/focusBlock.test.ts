// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { FOCUS_CLASS, FOCUS_HIGHLIGHT_MS, focusBlock, type FocusableEditor } from "./focusBlock.ts";
import { OVERLAY_TRACK_MS } from "./highlightOverlay.ts";

setupDom();

function block(id: string): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-id", id);
  el.scrollIntoView = vi.fn();
  return el;
}

const overlays = (): NodeListOf<HTMLElement> => document.querySelectorAll<HTMLElement>(`.${FOCUS_CLASS}`);

describe("focusBlock highlight", () => {
  let root: HTMLElement;
  let editor: FocusableEditor;

  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = { getBlock: (id) => ({ id }), setTextCursorPosition: vi.fn(), domElement: root };
  });

  afterEach(() => {
    root.remove();
    overlays().forEach((el) => el.remove());
    vi.useRealTimers();
  });

  it("never adds the class to the editor's element (the editor would re-render it and drop the class)", () => {
    const el = block("b1");
    root.appendChild(el);
    expect(focusBlock(editor, "b1")).toBeTypeOf("function");
    expect(el.classList.contains(FOCUS_CLASS)).toBe(false);
    expect(overlays()).toHaveLength(1);
  });

  it("keeps the highlight when the editor replaces the block's element, then removes it", () => {
    const first = block("b1");
    root.appendChild(first);
    focusBlock(editor, "b1");
    first.replaceWith(block("b1"));
    vi.advanceTimersByTime(OVERLAY_TRACK_MS * 2);
    expect(overlays()).toHaveLength(1);
    expect(overlays()[0]?.style.display).toBe("");

    vi.advanceTimersByTime(FOCUS_HIGHLIGHT_MS);
    expect(overlays()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not highlight a block the editor has not rendered", () => {
    expect(focusBlock(editor, "missing")).toBeUndefined();
    expect(overlays()).toHaveLength(0);
  });
});
