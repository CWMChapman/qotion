// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadId } from "@tn/core/contracts";
import { badgePositions, marginLeft, sameBlocks, threadsByBlock } from "./blockBadges.ts";
import { FOCUS_CLASS, focusBlock, type FocusableEditor } from "./focusBlock.ts";

function blockRoot(ids: string[]): HTMLElement {
  const root = document.createElement("div");
  for (const id of ids) {
    const block = document.createElement("div");
    block.setAttribute("data-node-type", "blockContainer");
    block.setAttribute("data-id", id);
    root.append(block);
  }
  return root;
}

const ids = (...values: string[]): ThreadId[] => values.map((value) => ThreadId.parse(`01950000-0000-7000-8000-00000000000${value}`));

const counted = (root: HTMLElement, blocks: Map<string, ThreadId[]>): [string, number][] =>
  badgePositions(root, blocks).map((p) => [p.blockId, p.threadIds.length]);

describe("badgePositions", () => {
  it("returns the blocks that have open threads and leaves the block elements untouched", () => {
    const root = blockRoot(["a", "b", "c"]);
    const before = root.innerHTML;
    expect(counted(root, new Map([["a", ids("1", "2")]]))).toEqual([["a", 2]]);
    expect(counted(root, new Map([["b", ids("1")]]))).toEqual([["b", 1]]);
    expect(root.innerHTML).toBe(before);
  });

  it("ignores threads of blocks that are not rendered", () => {
    expect(counted(blockRoot(["a"]), new Map([["removed-block", ids("1")]]))).toEqual([]);
  });

  it("centres the 24px box on the first line", () => {
    const root = blockRoot(["a"]);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 100, right: 500 } as DOMRect);
    const style = vi.spyOn(window, "getComputedStyle").mockReturnValue({ lineHeight: "36px" } as CSSStyleDeclaration);
    expect(badgePositions(root, new Map([["a", ids("1")]]))[0]?.top).toBe(118 - 12);
    style.mockRestore();
    vi.restoreAllMocks();
  });

  it("counts a block hidden in a closed toggle on the toggle", () => {
    const root = document.createElement("div");
    root.innerHTML = `<div data-node-type="blockContainer" data-id="t"><div class="bn-toggle-frame">
      <button class="bn-toggle-button" aria-expanded="false"></button><div class="bn-toggle-slot"><div class="bn-block-content"></div>
      <div class="bn-block-group"><div data-node-type="blockContainer" data-id="child"></div></div></div></div></div>`;
    expect(counted(root, new Map([["t", ids("1")], ["child", ids("2")]]))).toEqual([["t", 2]]);
  });
});

describe("threadsByBlock", () => {
  it("groups by the resolved block, ordered by position then age, and drops unplaced threads", () => {
    const [first, second, third, orphan] = ids("1", "2", "3", "4") as [ThreadId, ThreadId, ThreadId, ThreadId];
    const placements = new Map([[first, { blockId: "a", from: 9 }], [second, { blockId: "a", from: 2 }], [third, { blockId: "a", from: 2 }]]);
    const threads = [
      { id: first, createdAt: "2026-01-01" },
      { id: second, createdAt: "2026-01-03" },
      { id: third, createdAt: "2026-01-02" },
      { id: orphan, createdAt: "2026-01-01" },
    ];
    expect(threadsByBlock(placements, threads)).toEqual(new Map([["a", [third, second, first]]]));
  });
});

describe("margin icon helpers", () => {
  it("puts count and hover icons in one column, clamped inside the root", () => {
    expect(marginLeft(1000, 700)).toBe(700);
    expect(marginLeft(720, 700)).toBe(676);
  });

  it("compares block maps by content", () => {
    expect(sameBlocks(new Map([["a", ids("1")]]), new Map([["a", ids("1")]]))).toBe(true);
    expect(sameBlocks(new Map([["a", ids("1")]]), new Map([["b", ids("1")]]))).toBe(false);
    expect(sameBlocks(new Map([["a", ids("1", "2")]]), new Map([["a", ids("2", "1")]]))).toBe(false);
  });
});

describe("focusBlock", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is a no-op for ids that fail the block id pattern", () => {
    const editor = {
      getBlock: vi.fn(() => ({})),
      setTextCursorPosition: vi.fn(),
      domElement: blockRoot(["><x"]),
    } satisfies FocusableEditor & { getBlock: ReturnType<typeof vi.fn> };
    focusBlock(editor, '"><x');
    expect(editor.getBlock).not.toHaveBeenCalled();
    expect(editor.setTextCursorPosition).not.toHaveBeenCalled();
  });

  it("moves the cursor and highlights a known block for two seconds", () => {
    vi.useFakeTimers();
    const root = blockRoot(["a"]);
    // jsdom has no layout, so scrollIntoView is absent; the fixture block gets a stub.
    const scroll = vi.fn();
    const fixture = root.querySelector<HTMLElement>("[data-id='a']");
    if (fixture === null) throw new Error("fixture block missing");
    fixture.scrollIntoView = scroll;
    const editor: FocusableEditor = {
      getBlock: () => ({}),
      setTextCursorPosition: vi.fn(),
      domElement: root,
    };
    focusBlock(editor, "a");
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(`.${FOCUS_CLASS}`)).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    expect(document.querySelectorAll(`.${FOCUS_CLASS}`)).toHaveLength(0);
  });
});
