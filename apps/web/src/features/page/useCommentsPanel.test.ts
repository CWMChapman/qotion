// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { PageId, ThreadId } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { navigate } from "../../common/routing/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import { setupDom } from "../../test/dom.ts";
import { useCommentsPanel } from "./useCommentsPanel.ts";
import type { LinkScope } from "./threadLink.ts";

const PAGE = PageId.parse("01950000-0000-7000-8000-000000000101");
const THREAD = ThreadId.parse("01950000-0000-7000-8000-000000000a01");
const COMMENT = "01950000-0000-7000-8000-000000000b01";

const data = vi.hoisted(() => ({
  state: { pageId: "", loading: false, error: null as Error | null, threads: [] as unknown[] },
  orphans: new Set<string>(),
}));

vi.mock("../comments/index.ts", () => ({
  commentsStore: { getState: () => data.state, actions: { refresh: async () => undefined } },
  currentOrphans: () => data.orphans,
}));

setupDom();

const thread = (patch: object = {}) => ({ id: THREAD, blockId: "b1", resolvedAt: null, comments: [], ...patch });

async function follow(scope: LinkScope = "page", ms = 200) {
  window.history.replaceState(null, "", `/p?thread=${THREAD}&comment=${COMMENT}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
  const hook = renderHook(() => useCommentsPanel(PAGE, scope));
  await act(() => vi.advanceTimersByTimeAsync(ms));
  return hook;
}

function mount(html: string): void {
  document.body.insertAdjacentHTML("beforeend", html);
}

describe("useCommentsPanel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    data.state = { pageId: PAGE, loading: false, error: null, threads: [thread()] };
    data.orphans = new Set();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    window.history.replaceState(null, "", "/");
  });

  it("openThreads sets only the popover, and a new draft replaces it", () => {
    const { result } = renderHook(() => useCommentsPanel(PAGE, null));
    act(() => result.current.openThreads([THREAD], () => null));
    expect(result.current.popover?.threadIds).toEqual([THREAD]);
    expect(result.current.activeThreadId).toBe(THREAD);
    expect(result.current.open).toBe(false);

    act(() => result.current.commentBlock("b2"));
    expect(result.current.draft).toEqual({ v: 1, kind: "block", blockId: "b2" });
    expect(result.current.popover).toBeNull();
  });

  it("shows a linked inline thread in the popover, and closing it clears the URL", async () => {
    mount(`<div class="page-body"><span data-thread-ids="${THREAD}">x</span></div>`);
    const { result } = await follow();
    expect(result.current.popover).toMatchObject({ threadIds: [THREAD], commentId: COMMENT });
    expect(result.current.open).toBe(false);

    act(() => result.current.closePopover());
    expect(window.location.search).toBe("");
  });

  it("shows a linked page thread in the page discussion and stops flashing it", async () => {
    data.state.threads = [thread({ blockId: null })];
    mount(`<div class="page-inner"><section class="page-discussion"><div data-thread-id="${THREAD}"></div></section></div>`);
    const { result } = await follow();
    expect(result.current.linked).toMatchObject({ threadId: THREAD, commentId: COMMENT, flash: true });
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(result.current.linked?.flash).toBe(false);
    expect(window.location.search).toBe("");
  });

  it("shows a linked inline thread of a peeked row in the peek, not in the page under it", async () => {
    mount(`<div class="page-body"><span data-thread-ids="${THREAD}">host</span></div>`);
    mount(`<aside class="peek"><div class="page-body peek-body"></div></aside>`);
    const { result } = await follow("peek");
    expect(result.current.popover).toBeNull();
    document.querySelector(".peek-body")?.insertAdjacentHTML("beforeend", `<span data-thread-ids="${THREAD}">x</span>`);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(result.current.popover).toMatchObject({ threadIds: [THREAD], commentId: COMMENT });
    expect(result.current.open).toBe(false);
  });

  it("shows a linked page thread of a peeked row in the peek's discussion", async () => {
    data.state.threads = [thread({ blockId: null })];
    mount(`<aside class="peek"><section class="page-discussion"><div data-thread-id="${THREAD}"></div></section></aside>`);
    const { result } = await follow("peek");
    expect(result.current.linked).toMatchObject({ threadId: THREAD, commentId: COMMENT, flash: true });
    expect(result.current.open).toBe(false);
  });

  it("opens the panel, not the popover, where threads show there (a database or a page in Trash)", async () => {
    mount(`<div class="page-body"><span data-thread-ids="${THREAD}">x</span></div>`);
    const { result } = await follow("panel");
    expect(result.current.open).toBe(true);
    expect(result.current.popover).toBeNull();
  });

  it("opens the panel, with no toast, when the thread is not found and the list cannot be loaded", async () => {
    const show = vi.spyOn(toastStore, "show");
    show.mockClear();
    data.state.threads = [];
    data.state.error = new Error("offline");
    const { result } = await follow();
    expect(result.current.open).toBe(true);
    expect(show).not.toHaveBeenCalled();
  });

  it("drops its link when a row is peeked over the page, and keeps one that arrives with the peek", async () => {
    window.history.replaceState(null, "", `/p?thread=${THREAD}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    const hook = renderHook(({ links }: { links: LinkScope | null }) => useCommentsPanel(PAGE, links), {
      initialProps: { links: "page" as LinkScope | null },
    });
    act(() => navigate(`/p?thread=${THREAD}&peek=row`));
    hook.rerender({ links: null });
    expect(window.location.search).toBe("?peek=row");

    act(() => navigate(`/p?peek=row&thread=${THREAD}`));
    expect(window.location.search).toBe(`?peek=row&thread=${THREAD}`);
  });

  it.each([
    ["resolved", () => (data.state.threads = [thread({ resolvedAt: "2026-12-10T00:00:00.000Z" })])],
    ["orphaned", () => (data.orphans = new Set<string>([THREAD]))],
  ])("opens the panel for a %s thread", async (_name, arrange) => {
    arrange();
    const { result } = await follow();
    expect(result.current.open).toBe(true);
    expect(result.current.popover).toBeNull();
  });

  it("falls back to the panel when the highlight does not appear", async () => {
    mount(`<div class="page-body"><div class="bn-editor"></div></div>`);
    const { result } = await follow("page", 4000);
    expect(result.current.open).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.open).toBe(true);
  });

  it("says so for a thread that no longer exists", async () => {
    const show = vi.spyOn(toastStore, "show");
    data.state.threads = [];
    const { result } = await follow();
    expect(show).toHaveBeenCalledWith({ message: "This comment no longer exists" });
    expect(result.current.open).toBe(false);
    expect(window.location.search).toBe("");
  });
});
