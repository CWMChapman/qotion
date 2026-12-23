// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { requestPageComment } from "./discussionRequest.ts";
import { PageDiscussion } from "./PageDiscussion.tsx";

const PAGE_ID = PageId.parse("01950000-0000-7000-8000-000000000101");

const actions = vi.hoisted(() => ({ createThread: vi.fn(async () => true), reply: vi.fn(async () => true), suggest: vi.fn() }));
const data = vi.hoisted(() => ({ threads: [] as unknown[], error: null as { message: string } | null, mobile: false }));

vi.mock("./useStore.ts", () => ({
  commentsStore: { actions, getState: () => ({ error: data.error }) },
  useCommentsStore: (select: (s: object) => unknown) => select({ error: data.error }),
}));
vi.mock("../../common/layout/useIsMobile.ts", () => ({ useIsMobile: () => data.mobile }));
vi.mock("./threadProps.ts", () => ({
  useThreadData: () => ({
    threads: data.threads,
    shared: {
      userId: "u1",
      nameOf: () => "Ada",
      self: { id: "u1", name: "Ada" },
      mentions: { items: [], onQuery: () => undefined },
      actions: { reply: actions.reply, edit: vi.fn(), remove: vi.fn(), resolve: vi.fn(), copyLink: vi.fn() },
    },
  }),
}));

setupDom();

function thread(id: string, texts: string[], patch: object = {}) {
  const at = "2026-12-10T00:00:00.000Z";
  const comments = texts.map((text, index) => ({
    id: `${id}-c${index}`,
    author: { id: "u1", name: "Ada" },
    body: { v: 1, spans: [{ type: "text", text }] },
    createdAt: at,
    editedAt: null,
    deletedAt: null,
  }));
  return { id, pageId: PAGE_ID, anchor: { v: 1, kind: "page" }, blockId: null, createdAt: at, resolvedAt: null, comments, ...patch };
}

const send = (box: HTMLElement, text: string, label: string) => {
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: label }));
};

describe("PageDiscussion", () => {
  beforeEach(() => {
    data.threads = [];
    data.error = null;
    data.mobile = false;
    actions.createThread.mockClear();
    actions.reply.mockClear();
    window.sessionStorage.clear();
  });

  it("shows the label and the box on a row page with no discussion", () => {
    render(<PageDiscussion pageId={PAGE_ID} always readOnly={false} />);
    expect(screen.getByRole("heading", { name: "Discussions" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Add a comment" })).toBeTruthy();
  });

  it("stays hidden on a normal page until Add comment, then focuses the box", () => {
    data.threads = [thread("done", ["old"], { resolvedAt: "2026-12-10T01:00:00.000Z" })];
    render(<PageDiscussion pageId={PAGE_ID} always={false} readOnly={false} />);
    expect(screen.queryByRole("region", { name: "Discussions" })).toBeNull();
    act(() => requestPageComment(PAGE_ID));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Add a comment" }));
  });

  it("starts a new discussion from the bottom box and replies from a thread's Reply", () => {
    data.threads = [thread("t1", ["first"])];
    render(<PageDiscussion pageId={PAGE_ID} always={false} readOnly={false} />);
    send(screen.getByRole("textbox", { name: "Add a comment" }), "another", "Comment");
    expect(actions.createThread).toHaveBeenCalledWith({ body: { v: 1, spans: [{ type: "text", text: "another" }] } });
    expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    send(screen.getByRole("textbox", { name: "Reply" }), "answer", "Reply");
    expect(actions.reply).toHaveBeenCalledWith("t1", { v: 1, spans: [{ type: "text", text: "answer" }] });
  });

  it("folds a long thread to its first and last comment", () => {
    data.threads = [thread("t1", ["one", "two", "three", "four"])];
    render(<PageDiscussion pageId={PAGE_ID} always readOnly={false} />);
    expect(screen.queryByText("two")).toBeNull();
    expect(screen.getByText("four")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "2 more replies" }));
    expect(screen.getByText("two")).toBeTruthy();
  });

  it("shows a trashed page's threads without a box to add more", () => {
    data.threads = [thread("t1", ["kept"])];
    render(<PageDiscussion pageId={PAGE_ID} always readOnly />);
    expect(screen.getByText("kept")).toBeTruthy();
    expect(screen.getByText("This page is in Trash")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Add a comment" })).toBeNull();
  });

  it("types in a sheet on a phone and closes it on posting", () => {
    data.mobile = true;
    render(<PageDiscussion pageId={PAGE_ID} always={false} readOnly={false} />);
    act(() => requestPageComment(PAGE_ID));
    expect(screen.getByRole("dialog", { name: "Add a comment" })).toBeTruthy();
    send(screen.getByRole("textbox", { name: "Add a comment" }), "from the phone", "Comment");
    expect(actions.createThread).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the store's error only after its own post failed", async () => {
    data.error = { message: "Comments need a connection" };
    const view = render(<PageDiscussion pageId={PAGE_ID} always readOnly={false} />);
    expect(screen.queryByRole("alert")).toBeNull();
    actions.createThread.mockResolvedValueOnce(false);
    await act(async () => send(screen.getByRole("textbox", { name: "Add a comment" }), "lost", "Comment"));
    view.rerender(<PageDiscussion pageId={PAGE_ID} always readOnly={false} />);
    expect(screen.getByRole("alert").textContent).toContain("Comments need a connection");
  });
});
