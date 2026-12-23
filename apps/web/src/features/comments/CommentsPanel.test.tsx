// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CommentId, PageId, type ThreadId } from "@tn/core/contracts";
import { Sheet } from "../../common/ui/Sheet.tsx";
import { setupDom } from "../../test/dom.ts";
import { keepClientKey } from "./clientKeys.ts";
import { CommentsPanel } from "./CommentsPanel.tsx";
import { reportOrphans } from "./orphans.ts";

const ids = vi.hoisted(() => ({
  PAGE_ID: "01950000-0000-7000-8000-000000000101",
  USER_ID: "01950000-0000-7000-8000-000000000001",
  WORKSPACE_ID: "01950000-0000-7000-8000-000000000010",
}));
const PAGE_ID = PageId.parse(ids.PAGE_ID);

const store = vi.hoisted(() => ({
  actions: {
    load: vi.fn(async () => undefined),
    createThread: vi.fn(async () => true),
    reply: vi.fn(async () => undefined),
    edit: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    resolve: vi.fn(async () => undefined),
    suggest: vi.fn(),
    handleEvent: vi.fn(),
    handleReset: vi.fn(),
    clearError: vi.fn(),
  },
}));

vi.mock("../account/index.ts", () => ({
  useAccountStore: () => "Ada",
  useAccount: () => ({
    accountIndex: 0,
    userId: ids.USER_ID,
    workspace: { id: ids.WORKSPACE_ID, slug: "ada-1a2b", name: "Ada Workspace" },
  }),
}));

vi.mock("../../common/realtime/index.ts", () => ({
  getSocket: () => ({ subscribe: () => () => undefined, onReset: () => () => undefined }),
}));

const state = vi.hoisted(() => ({ threads: [] as unknown[] }));

vi.mock("./useStore.ts", () => {
  const base = { pageId: "01950000-0000-7000-8000-000000000101", names: {}, mentionable: [], error: null, loading: false };
  return {
    commentsStore: { actions: store.actions },
    useCommentsStore: (select: (s: object) => unknown) => select({ ...base, threads: state.threads }),
  };
});

setupDom();

function renderPanel(props: { composeBlockId?: string; onComposeBlockDone?: () => void } = {}) {
  return render(
    <CommentsPanel
      pageId={PAGE_ID}
      composeBlockId={props.composeBlockId as never}
      onComposeBlockDone={props.onComposeBlockDone}
      onSelectBlock={() => undefined}
    />,
  );
}

describe("CommentsPanel composers", () => {
  beforeEach(() => {
    store.actions.createThread.mockClear();
  });

  it("keeps the page-level composer when no block is chosen and creates a thread without a block id", () => {
    renderPanel();
    expect(screen.queryByRole("region", { name: "Comment on this block" })).toBeNull();
    const input = screen.getByRole("textbox", { name: "Comment on this page" });
    fireEvent.change(input, { target: { value: "Overall nice" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(store.actions.createThread).toHaveBeenCalledWith({
      body: { v: 1, spans: [{ type: "text", text: "Overall nice" }] },
      onShown: expect.any(Function),
    });
  });

  it("anchors the composer to the chosen block, replacing the page composer, and clears it after submit", async () => {
    const onDone = vi.fn();
    renderPanel({ composeBlockId: "blk_2", onComposeBlockDone: onDone });
    expect(screen.queryByRole("textbox", { name: "Comment on this page" })).toBeNull();
    const input = screen.getByRole("textbox", { name: "Comment on this block" });
    fireEvent.change(input, { target: { value: "Please review" } });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(store.actions.createThread).toHaveBeenCalledWith({
      blockId: "blk_2",
      body: { v: 1, spans: [{ type: "text", text: "Please review" }] },
      onShown: expect.any(Function),
    });
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it("cancels the block composer with Escape and reports it as done without creating a thread", () => {
    const onDone = vi.fn();
    renderPanel({ composeBlockId: "blk_2", onComposeBlockDone: onDone });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Comment on this block" }), { key: "Escape" });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(store.actions.createThread).not.toHaveBeenCalled();
  });
});

const at = (hour: number) => `2026-12-09T${String(hour).padStart(2, "0")}:00:00.000Z`;
const threadId = (n: number) => `01950000-0000-7000-8000-000000000a0${n}`;

function thread(n: number, text: string, extra: object = {}) {
  const author = { kind: "user", id: ids.USER_ID, clientId: null };
  const body = { v: 1, spans: [{ type: "text", text }] };
  return {
    id: threadId(n),
    pageId: ids.PAGE_ID,
    blockId: null,
    anchor: { v: 1, kind: "page" },
    createdBy: ids.USER_ID,
    createdAt: at(1),
    lastActivityAt: at(n),
    resolvedAt: null,
    resolvedBy: null,
    version: 1,
    comments: [{ id: `01950000-0000-7000-8000-000000000b0${n}`, threadId: threadId(n), author, body, createdAt: at(1), editedAt: null, deletedAt: null, version: 1 }],
    ...extra,
  };
}

const rel = { fmt: "y13", b64: "AAAA" };
const range = (n: number, text: string) =>
  thread(n, text, { blockId: "b1", anchor: { v: 1, kind: "range", blockId: "b1", quote: `quote ${n}`, start: rel, end: rel } });
const block = (n: number, text: string) => thread(n, text, { blockId: "gone", anchor: { v: 1, kind: "block", blockId: "gone" } });
const cards = () => screen.queryAllByRole("region", { name: "Comment thread" });
const texts = () => cards().map((card) => card.querySelector(".comments-body")?.textContent);

describe("CommentsPanel list", () => {
  const view = (onSelectBlock = vi.fn(), extra: { readOnly?: boolean } = {}) => (
    <CommentsPanel pageId={PAGE_ID} onSelectBlock={onSelectBlock} {...extra} />
  );

  afterEach(() => {
    // Before the body is cleared below: sheets and popovers are portals in it.
    cleanup();
    state.threads = [];
    reportOrphans([threadId(2) as ThreadId], []);
    document.body.innerHTML = "";
  });

  it("lists page and inline threads by recent activity with their context, and holds that order", () => {
    state.threads = [thread(1, "page one"), range(3, "on text")];
    const { rerender } = render(view());
    expect(texts()).toEqual(["on text", "page one"]);
    expect(within(cards()[0]!).getByRole("button", { name: "quote 3" })).toBeTruthy();
    expect(within(cards()[1]!).getByText("Page")).toBeTruthy();
    state.threads = [{ ...thread(1, "page one"), lastActivityAt: at(9) }, range(3, "on text")];
    rerender(view());
    expect(texts()).toEqual(["on text", "page one"]);
  });

  it("shows resolved threads only under Resolved", () => {
    state.threads = [thread(1, "still open"), thread(2, "done", { resolvedAt: at(4), resolvedBy: ids.USER_ID })];
    render(view());
    expect(texts()).toEqual(["still open"]);
    fireEvent.click(screen.getByRole("tab", { name: "Resolved" }));
    expect(texts()).toEqual(["done"]);
  });

  it("marks a lost range with its grey quote, and a deleted block without a quote", async () => {
    document.body.innerHTML = '<div class="page-body"><div class="bn-editor"><div data-node-type="blockContainer" data-id="b1">x</div></div></div>';
    state.threads = [range(2, "lost text"), block(1, "lost block")];
    reportOrphans([threadId(2) as ThreadId], [threadId(2) as ThreadId]);
    render(view(), { container: document.body.appendChild(document.createElement("div")) });
    expect(within(cards()[0]!).getByText("Text deleted")).toBeTruthy();
    expect(within(cards()[0]!).getByText("quote 2").className).toContain("--lost");
    await within(cards()[1]!).findByText("Block deleted");
    expect(cards()[1]!.querySelector(".comments-thread__quote")).toBeNull();
  });

  it("shows the place when an inline card or its quote is clicked, and not from its controls", () => {
    const onSelect = vi.fn();
    state.threads = [range(3, "on text"), thread(1, "page one")];
    render(view(onSelect));
    fireEvent.click(screen.getByRole("button", { name: "quote 3" }));
    fireEvent.click(within(cards()[0]!).getByText("on text"));
    fireEvent.click(within(cards()[0]!).getByRole("textbox", { name: "Reply" }));
    fireEvent.click(within(cards()[1]!).getByText("page one"));
    expect(onSelect.mock.calls).toEqual([["b1"], ["b1"]]);
  });

  it("says a resolved range lost its text on the Resolved tab", () => {
    state.threads = [range(2, "done")].map((t) => ({ ...t, resolvedAt: at(4), resolvedBy: ids.USER_ID }));
    reportOrphans([threadId(2) as ThreadId], [threadId(2) as ThreadId]);
    render(view());
    fireEvent.click(screen.getByRole("tab", { name: "Resolved" }));
    expect(within(cards()[0]!).getByText("Text deleted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "quote 2" })).toBeNull();
  });

  // As PageCommentsDrawer mounts it on a phone: the thread's view is a panel pushed into the drawer's sheet.
  const phone = (onSelectBlock = vi.fn()) => (
    <Sheet open variant="full" title="Comments" onClose={() => undefined}>
      <CommentsPanel pageId={PAGE_ID} onSelectBlock={onSelectBlock} dockComposer />
    </Sheet>
  );
  const pushed = () => document.querySelector<HTMLElement>(".sheet__panel--pushed");
  const back = () => screen.queryByRole("button", { name: "Back" });

  it("opens a tapped thread on its own in the phone sheet, with Back to the list", () => {
    state.threads = [range(3, "on text"), thread(1, "page one")];
    render(phone());
    fireEvent.click(within(cards()[1]!).getByText("page one"));
    expect(within(pushed()!).getByText("page one")).toBeTruthy();
    expect(within(pushed()!).queryByText("on text")).toBeNull();
    fireEvent.click(back()!);
    expect(back()).toBeNull();
    expect(pushed()).toBeNull();
  });

  it("does not reopen a resolved thread's view on the Resolved tab or after a reopen", () => {
    const open = thread(1, "page one");
    state.threads = [open];
    const { rerender } = render(phone());
    fireEvent.click(within(cards()[0]!).getByText("page one"));
    expect(back()).toBeTruthy();
    state.threads = [{ ...open, resolvedAt: at(4), resolvedBy: ids.USER_ID }];
    rerender(phone());
    expect(back()).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Resolved" }));
    expect(texts()).toEqual(["page one"]);
    expect(back()).toBeNull();
    state.threads = [open];
    rerender(phone());
    fireEvent.click(screen.getByRole("tab", { name: "Open" }));
    expect(back()).toBeNull();
  });

  it("opens an orphan's own view without looking for its lost place", () => {
    const onSelectBlock = vi.fn();
    state.threads = [range(2, "lost text")];
    reportOrphans([threadId(2) as ThreadId], [threadId(2) as ThreadId]);
    render(phone(onSelectBlock));
    fireEvent.click(within(cards()[0]!).getByText("lost text"));
    expect(back()).toBeTruthy();
    expect(onSelectBlock).not.toHaveBeenCalled();
  });

  const linked = (commentId: string) => (
    <CommentsPanel pageId={PAGE_ID} onSelectBlock={() => undefined} focus={{ threadId: threadId(1), commentId: commentId as CommentId }} />
  );
  const withReply = () => {
    const base = thread(1, "first");
    const reply = { ...base.comments[0]!, id: "01950000-0000-7000-8000-000000000c01" };
    return { ...base, comments: [...base.comments, reply] };
  };
  const flashedIds = () => [...document.querySelectorAll(".comments-item--flash")].map((el) => el.getAttribute("data-comment-id"));

  it("flashes only the linked comment, scrolls to it alone, and stops after two seconds", () => {
    vi.useFakeTimers();
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    const linkedThread = withReply();
    state.threads = [linkedThread];
    const id = linkedThread.comments[1]!.id;
    render(linked(id));
    expect(flashedIds()).toEqual([id]);
    expect(scrolled.map((el) => el.getAttribute("data-comment-id"))).toEqual([id]);
    act(() => void vi.advanceTimersByTime(2000));
    expect(flashedIds()).toEqual([]);
    vi.useRealTimers();
  });

  it("still highlights the thread of a link to an unknown comment", () => {
    state.threads = [withReply()];
    render(linked("01950000-0000-7000-8000-000000000c09"));
    expect(cards()[0]!.className).toContain("--highlighted");
    expect(flashedIds()).toEqual([]);
  });

  it("drops the person filter for a linked thread it would hide", () => {
    const other = "01950000-0000-7000-8000-000000000002";
    const mine = thread(1, "mine");
    const base = thread(2, "theirs");
    const theirs = { ...base, comments: [{ ...base.comments[0]!, author: { kind: "user", id: other, clientId: null } }] };
    state.threads = [mine, theirs];
    const panel = (focused?: string) => (
      <CommentsPanel pageId={PAGE_ID} onSelectBlock={() => undefined} focus={focused === undefined ? {} : { threadId: focused }} />
    );
    const { rerender } = render(panel());
    fireEvent.click(screen.getByRole("button", { name: "Filter by person" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "You" }));
    expect(texts()).toEqual(["mine"]);
    rerender(panel(theirs.id));
    expect(texts()).toEqual(["theirs", "mine"]);
  });

  it("keeps a comment's open menu when the server copy replaces the posted one", () => {
    state.threads = [thread(1, "posted")];
    const { rerender } = render(view());
    fireEvent.click(screen.getByRole("button", { name: "Comment actions" }));
    const base = thread(1, "posted");
    const server = { ...base, id: threadId(7), comments: [{ ...base.comments[0]!, id: threadId(8), threadId: threadId(7) }] };
    keepClientKey(server.id, base.id);
    keepClientKey(server.comments[0]!.id, base.comments[0]!.id);
    state.threads = [server];
    rerender(view());
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeTruthy();
    // Closed here: the popover's portal must unmount before the body is cleared.
    fireEvent.click(screen.getByRole("button", { name: "Comment actions" }));
  });

  it("offers nothing that writes on a trashed page", () => {
    state.threads = [thread(1, "old")];
    render(view(vi.fn(), { readOnly: true }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resolve thread" })).toBeNull();
    expect(screen.getByText("This page is in Trash")).toBeTruthy();
  });
});
