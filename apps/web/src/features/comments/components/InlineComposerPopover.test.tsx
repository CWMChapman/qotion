// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageId } from "@tn/core/contracts";
import { setupDom } from "../../../test/dom.ts";
import { InlineComposerPopover } from "./InlineComposerPopover.tsx";

const ids = vi.hoisted(() => ({ PAGE_ID: "01950000-0000-7000-8000-000000000101", USER_ID: "01950000-0000-7000-8000-000000000001" }));
const PAGE_ID = PageId.parse(ids.PAGE_ID);
const held = vi.hoisted(() => ({
  error: null as { code: string; message: string } | null,
  createThread: vi.fn(async () => true),
}));

vi.mock("../../account/index.ts", () => ({
  useAccountStore: () => "Ada",
  useAccount: () => ({ accountIndex: 0, userId: ids.USER_ID, workspace: { id: "w", slug: "ada" } }),
}));
vi.mock("../../../common/realtime/index.ts", () => ({
  getSocket: () => ({ subscribe: () => () => undefined, onReset: () => () => undefined }),
}));
vi.mock("../useStore.ts", () => {
  const state = () => ({ pageId: ids.PAGE_ID, names: {}, mentionable: [], error: held.error, loading: false, threads: [] });
  return {
    commentsStore: { getState: state, actions: { load: vi.fn(), createThread: held.createThread, suggest: vi.fn(), clearError: vi.fn() } },
    useCommentsStore: (select: (s: object) => unknown) => select(state()),
  };
});

setupDom();

const anchor = { v: 1, kind: "block", blockId: "b1" } as const;
const body = { v: 1, spans: [{ type: "text", text: "Looks good" }] };

function open() {
  const onClose = vi.fn();
  render(<InlineComposerPopover pageId={PAGE_ID} anchor={anchor as never} onClose={onClose} />);
  const input = screen.getByRole("textbox", { name: "Add a comment" });
  return { onClose, input };
}

describe("InlineComposerPopover", () => {
  beforeEach(() => {
    held.error = null;
    held.createThread.mockClear();
    localStorage.clear();
  });

  it("posts the anchored comment on Enter and closes once it is saved", async () => {
    const { onClose, input } = open();
    fireEvent.change(input, { target: { value: "Looks good" } });
    await act(async () => void fireEvent.keyDown(input, { key: "Enter" }));
    expect(held.createThread).toHaveBeenCalledWith({ anchor, body, onShown: expect.any(Function) });
    expect(onClose).toHaveBeenCalled();
  });

  it("cancels on Escape, also with text in the box", () => {
    const { onClose, input } = open();
    fireEvent.change(input, { target: { value: "half" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
    expect(held.createThread).not.toHaveBeenCalled();
  });

  it("keeps a filled box open on an outside press", () => {
    const { onClose, input } = open();
    fireEvent.change(input, { target: { value: "half" } });
    fireEvent.pointerDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("posts on the page once the selected text is gone, also after a refresh cleared the error", async () => {
    held.createThread.mockImplementationOnce(async () => {
      held.error = { code: "ANCHOR_TEXT_GONE", message: "The selected text was deleted. Post as a page comment?" };
      return false;
    });
    const { input } = open();
    fireEvent.change(input, { target: { value: "Looks good" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Comment" })));
    held.error = null;
    fireEvent.change(input, { target: { value: "Looks good" } });
    expect(screen.getByRole("alert").textContent).toContain("deleted");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Post on page" })));
    expect(held.createThread).toHaveBeenLastCalledWith({ body, onShown: expect.any(Function) });
  });

  it("drops the text on Escape: the next comment in the block starts empty", () => {
    const first = open();
    fireEvent.change(first.input, { target: { value: "half" } });
    fireEvent.keyDown(first.input, { key: "Escape" });
    cleanup();
    const range = { v: 1, kind: "range", blockId: "b1", start: "AA", end: "BB" };
    render(<InlineComposerPopover pageId={PAGE_ID} anchor={range as never} onClose={vi.fn()} />);
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Add a comment" }).value).toBe("");
  });
});
