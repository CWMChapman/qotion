// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageId, type ThreadId } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { threadSpot } from "./popoverBehaviour.ts";
import { ThreadPopover } from "./ThreadPopover.tsx";

const ids = vi.hoisted(() => ({ PAGE_ID: "01950000-0000-7000-8000-000000000101", USER_ID: "01950000-0000-7000-8000-000000000001" }));
const PAGE_ID = PageId.parse(ids.PAGE_ID);
const held = vi.hoisted(() => ({ threads: [] as { id: string; resolvedAt: string | null }[], resolve: vi.fn() }));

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
    commentsStore: { getState: state, actions: { load: vi.fn(), resolve: held.resolve, suggest: vi.fn() } },
    useCommentsStore: (select: (s: object) => unknown) => select(state()),
  };
});

setupDom();

const thread = (n: number, text: string) => ({
  id: `01950000-0000-7000-8000-00000000020${n}`,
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

function view(wanted: number[], onClose = vi.fn()) {
  const threadIds = wanted.map((n) => thread(n, "").id as ThreadId);
  return <ThreadPopover pageId={PAGE_ID} threadIds={threadIds} getAnchorRect={rect} onClose={onClose} />;
}

describe("ThreadPopover", () => {
  beforeEach(() => {
    held.threads = [thread(1, "first"), thread(2, "second"), thread(3, "third")];
  });

  it("renders only the given threads, in their order", () => {
    render(view([2, 1]));
    const dialog = screen.getByRole("dialog", { name: "Comments" });
    const shown = within(dialog).getAllByRole("region", { name: "Comment thread" });
    expect(shown.map((card) => card.getAttribute("data-thread-id"))).toEqual([thread(2, "").id, thread(1, "").id]);
    expect(within(dialog).queryByText("third")).toBeNull();
  });

  it("goes right of the text column, and below the line when the margin is narrow", () => {
    const anchor = { line: { top: 200, bottom: 224, left: 0, right: 0 }, columnRight: 700, blockLeft: 100 };
    const wide = threadSpot(anchor, { width: 1440, height: 900, own: 200 });
    expect(wide.left).toBeGreaterThan(700);
    expect(wide.top).toBe(192);
    const narrow = threadSpot(anchor, { width: 900, height: 900, own: 200 });
    expect(narrow).toMatchObject({ left: 100, top: 228 });
  });

  it("closes on Escape and gives the focus back to the trigger", () => {
    const trigger = document.body.appendChild(document.createElement("button"));
    trigger.focus();
    const onClose = vi.fn();
    render(view([1], onClose));
    const reply = screen.getByRole("textbox", { name: "Reply" });
    reply.focus();
    fireEvent.keyDown(reply, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("takes the focus from the margin icon, but leaves the editor's caret alone", () => {
    const rendered = render(view([1]));
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Comments" }));
    rendered.unmount();
    const editor = document.body.appendChild(document.createElement("div"));
    editor.className = "bn-editor";
    editor.tabIndex = 0;
    editor.focus();
    render(view([1]));
    expect(document.activeElement).toBe(editor);
    editor.remove();
  });

  it("stays right of the text column when its highlight is not drawn", () => {
    const editor = document.body.appendChild(document.createElement("div"));
    editor.className = "bn-editor";
    editor.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 100, right: 500 }) as DOMRect;
    render(view([1]));
    expect(screen.getByRole("dialog", { name: "Comments" }).style.left).toBe("536px");
    editor.remove();
  });

  it("closes once its last thread is resolved", () => {
    const onClose = vi.fn();
    const rendered = render(view([1], onClose));
    fireEvent.click(screen.getByRole("button", { name: "Resolve thread" }));
    expect(held.resolve).toHaveBeenCalledWith(thread(1, "").id, true);
    expect(onClose).not.toHaveBeenCalled();
    held.threads = [{ ...thread(1, "first"), resolvedAt: "2026-01-02T00:00:00.000Z" } as never];
    rendered.rerender(view([1], onClose));
    expect(onClose).toHaveBeenCalled();
  });
});
