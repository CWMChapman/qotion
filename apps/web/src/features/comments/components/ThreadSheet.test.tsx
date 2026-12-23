// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageId, type ThreadId } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { loadDraft } from "./drafts.ts";
import { InlineComposerPopover } from "./InlineComposerPopover.tsx";
import { ThreadPopover } from "./ThreadPopover.tsx";

const ids = vi.hoisted(() => ({ PAGE_ID: "01950000-0000-7000-8000-000000000101", USER_ID: "01950000-0000-7000-8000-000000000001" }));
const PAGE_ID = PageId.parse(ids.PAGE_ID);
const held = vi.hoisted(() => ({ threads: [] as unknown[] }));

vi.mock("../../../common/layout/useIsMobile.ts", () => ({ useIsMobile: () => true }));
vi.mock("../../account/index.ts", () => ({
  useAccountStore: () => "Ada",
  useAccount: () => ({ accountIndex: 0, userId: ids.USER_ID, workspace: { id: "w", slug: "ada" } }),
}));
vi.mock("../../../common/realtime/index.ts", () => ({
  getSocket: () => ({ subscribe: () => () => undefined, onReset: () => () => undefined }),
}));
vi.mock("../useStore.ts", () => {
  const state = () => ({ pageId: ids.PAGE_ID, names: {}, mentionable: [], error: null, loading: false, threads: held.threads });
  return {
    commentsStore: { getState: state, actions: { load: vi.fn(), suggest: vi.fn(), clearError: vi.fn() } },
    useCommentsStore: (select: (s: object) => unknown) => select(state()),
  };
});

setupDom();

const threadId = (n: number) => `01950000-0000-7000-8000-00000000020${n}` as ThreadId;
const thread = (n: number, text: string) => ({
  id: threadId(n),
  pageId: ids.PAGE_ID,
  blockId: "b1",
  anchor: { v: 1, kind: "block", blockId: "b1" },
  createdAt: "2026-01-01T00:00:00.000Z",
  lastActivityAt: "2026-01-01T00:00:00.000Z",
  resolvedAt: null,
  version: 0,
  comments: [
    {
      id: `01950000-0000-7000-8000-00000000030${n}`,
      author: { kind: "user", id: ids.USER_ID, clientId: null, name: "Ada" },
      body: { v: 1, spans: [{ type: "text", text }] },
      createdAt: "2026-01-01T00:00:00.000Z",
      editedAt: null,
      deletedAt: null,
    },
  ],
});
const rect = () => ({ top: 100, bottom: 124, centerY: 112 });
const popover = (wanted: number[]) => (
  <ThreadPopover pageId={PAGE_ID} threadIds={wanted.map(threadId)} getAnchorRect={rect} onClose={vi.fn()} />
);

describe("comment sheets on a phone", () => {
  beforeEach(() => {
    held.threads = [thread(1, "first"), thread(2, "second"), thread(3, "third")];
    localStorage.clear();
  });

  it("thread sheet is not the panel sheet: half height, only the tapped thread", () => {
    render(popover([2]));
    const dialog = screen.getByRole("dialog", { name: "Comments" });
    expect(dialog.className).toContain("sheet-root--bottom");
    expect(within(dialog).getByText("second")).toBeTruthy();
    expect(within(dialog).queryByText("first")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
  });

  it("lists several threads, opens one and goes back", () => {
    render(popover([1, 2]));
    expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /second/ }));
    expect(screen.getByRole("textbox", { name: "Reply" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull();
    expect(screen.getByRole("button", { name: /first/ })).toBeTruthy();
  });

  it("composes in a sheet under the selected words", () => {
    const anchor = { v: 1, kind: "range", blockId: "b1", quote: "the words", start: "AA", end: "BB" };
    render(<InlineComposerPopover pageId={PAGE_ID} anchor={anchor as never} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "New comment" });
    expect(within(dialog).getByText("the words")).toBeTruthy();
    expect(within(dialog).getByRole("textbox", { name: "Add a comment" })).toBeTruthy();
  });

  it("shows rows as plain text, with no link inside the button", () => {
    const linked = thread(1, "see https://example.com/a");
    held.threads = [linked, thread(2, "second")];
    render(popover([1, 2]));
    expect(screen.getByRole("button", { name: /see https:\/\/example\.com\/a/ })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("does not push a picked thread again after it was gone and came back", () => {
    const { rerender } = render(popover([1, 2, 3]));
    fireEvent.click(screen.getByRole("button", { name: /second/ }));
    held.threads = [thread(1, "first"), thread(3, "third")];
    rerender(popover([1, 2, 3]));
    held.threads = [thread(1, "first"), thread(2, "second"), thread(3, "third")];
    rerender(popover([1, 2, 3]));
    expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  const anchor = { v: 1, kind: "range", blockId: "b1", quote: "the words", start: "AA", end: "BB" };
  const draftKey = `${ids.USER_ID}.${ids.PAGE_ID}.inline.b1`;
  const typed = (onClose: () => void) => {
    const view = render(<InlineComposerPopover pageId={PAGE_ID} anchor={anchor as never} onClose={onClose} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Add a comment" }), { target: { value: "half done" } });
    return view;
  };

  it("keeps the composer sheet's draft when the scrim closes it", () => {
    const onClose = vi.fn();
    const first = typed(onClose);
    fireEvent.click(screen.getByRole("dialog", { name: "New comment" }).querySelector(".sheet-scrim")!);
    expect(onClose).toHaveBeenCalledTimes(1);
    first.unmount();
    expect(loadDraft(draftKey)?.text).toBe("half done");
    render(<InlineComposerPopover pageId={PAGE_ID} anchor={anchor as never} onClose={onClose} />);
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Add a comment" });
    expect(input.value).toBe("half done");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  });

  it.each([
    ["Escape", () => fireEvent.keyDown(screen.getByRole("textbox", { name: "Add a comment" }), { key: "Escape" })],
    ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
  ])("drops the composer sheet's draft on %s", (_, leave) => {
    const onClose = vi.fn();
    typed(onClose);
    leave();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(loadDraft(draftKey)).toBeNull();
  });
});
