// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { FOCUS_CLASS, FOCUS_HIGHLIGHT_MS } from "./focusBlock.ts";
import { BlockFocus, FOCUS_RETRY_LIMIT, FOCUS_RETRY_MS } from "./BlockFocus.tsx";

interface FakeEditor {
  blocks: Set<string>;
  getBlock(id: string): unknown;
  setTextCursorPosition: ReturnType<typeof vi.fn>;
  domElement: HTMLElement;
}

const harness = vi.hoisted(() => ({ editor: null as unknown as FakeEditor }));

vi.mock("@blocknote/react", () => ({ useBlockNoteEditor: () => harness.editor }));
vi.mock("../schema.ts", () => ({ editorSchema: {} }));

setupDom();

function makeEditor(): FakeEditor {
  const root = document.createElement("div");
  const blocks = new Set<string>();
  return {
    blocks,
    getBlock: (id) => (blocks.has(id) ? { id } : undefined),
    setTextCursorPosition: vi.fn(),
    domElement: root,
  };
}

/** Adds a rendered block to the fake document, as the synced doc would. */
function addBlock(editor: FakeEditor, id: string): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-id", id);
  el.scrollIntoView = vi.fn();
  editor.domElement.appendChild(el);
  editor.blocks.add(id);
  return el;
}

describe("BlockFocus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    harness.editor = makeEditor();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("focuses and highlights the block once it appears after mount, then stops retrying", () => {
    const editor = harness.editor;
    render(<BlockFocus blockId="blk_1" />);
    expect(editor.setTextCursorPosition).not.toHaveBeenCalled();

    vi.advanceTimersByTime(FOCUS_RETRY_MS * 3);
    const el = addBlock(editor, "blk_1");
    vi.advanceTimersByTime(FOCUS_RETRY_MS);

    expect(editor.setTextCursorPosition).toHaveBeenCalledTimes(1);
    expect(editor.setTextCursorPosition).toHaveBeenCalledWith("blk_1", "start");
    // The editor's own element is never touched; an overlay outside the editor carries the highlight.
    expect(el.classList.contains(FOCUS_CLASS)).toBe(false);
    expect(document.querySelectorAll(`.${FOCUS_CLASS}`)).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(2); // only the overlay's tracker and expiry remain

    vi.advanceTimersByTime(FOCUS_HIGHLIGHT_MS);
    expect(document.querySelectorAll(`.${FOCUS_CLASS}`)).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after the retry budget and leaves no timer behind", () => {
    const editor = harness.editor;
    render(<BlockFocus blockId="blk_missing" />);
    vi.advanceTimersByTime(FOCUS_RETRY_MS * (FOCUS_RETRY_LIMIT + 5));
    expect(editor.setTextCursorPosition).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the pending retry on unmount", () => {
    const { unmount } = render(<BlockFocus blockId="blk_later" />);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("removes its highlight on unmount, so a re-run effect never stacks a second one", () => {
    addBlock(harness.editor, "blk_1");
    const { unmount } = render(<BlockFocus blockId="blk_1" />);
    expect(document.querySelectorAll(`.${FOCUS_CLASS}`)).toHaveLength(1);
    unmount();
    expect(document.querySelectorAll(`.${FOCUS_CLASS}`)).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does nothing for an undefined or malformed block id", () => {
    const editor = harness.editor;
    render(<BlockFocus blockId={undefined} />);
    render(<BlockFocus blockId={"><x"} />);
    expect(vi.getTimerCount()).toBe(0);
    expect(editor.setTextCursorPosition).not.toHaveBeenCalled();
  });
});
