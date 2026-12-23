// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CommentId, PageId, type Thread, ThreadId, UserId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { toastStore } from "../../common/ui/index.ts";
import { commentsApi } from "./api.ts";
import { useInlineThreads } from "./inlineThreads.ts";
import { removeWithUndo } from "./pendingDelete.ts";
import { commentsStore } from "./useStore.ts";

setupDom();

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const PAGE = PageId.parse("01950000-0000-7000-8000-000000000101");
const ID = ThreadId.parse("01950000-0000-7000-8000-000000000a01");
const COMMENT = CommentId.parse("01950000-0000-7000-8000-000000000b01");
const AT = "2026-12-09T11:00:00.000Z";

const THREAD: Thread = {
  id: ID,
  pageId: PAGE,
  blockId: "b1" as Thread["blockId"],
  anchor: { v: 1, kind: "block", blockId: "b1" },
  createdBy: USER,
  createdAt: AT,
  lastActivityAt: AT,
  resolvedAt: null,
  resolvedBy: null,
  version: 1,
  comments: [
    {
      id: COMMENT,
      threadId: ID,
      author: { kind: "user", id: USER, clientId: null },
      body: { v: 1, spans: [{ type: "text", text: "Hi" }] },
      createdAt: AT,
      editedAt: null,
      deletedAt: null,
      version: 1,
    },
  ],
};

describe("useInlineThreads", () => {
  it("returns a stable list, without a thread whose last comment is pending delete", async () => {
    vi.spyOn(commentsApi, "list").mockResolvedValue({ threads: [THREAD] });
    const ctx = { account: 0, userId: USER, pageId: PAGE };
    const { result, rerender } = renderHook(() => useInlineThreads(PAGE));
    await act(() => commentsStore.actions.load(ctx));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    expect(first.map((t) => t.id)).toEqual([ID]);
    act(() => removeWithUndo(ctx, COMMENT));
    expect(result.current).toEqual([]);
    act(() => toastStore.getState().at(-1)?.action?.onAction());
    expect(result.current).toBe(first);
    toastStore.clear();
  });
});
