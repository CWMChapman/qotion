// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CommentId, PageId, type Thread, ThreadId, UserId } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { toastStore } from "../../common/ui/index.ts";
import { commentsApi } from "./api.ts";
import { useOpenThreadCount } from "./openCount.ts";
import { removeWithUndo } from "./pendingDelete.ts";
import { commentsStore } from "./useStore.ts";

setupDom();

const AT = "2026-12-09T11:00:00.000Z";
const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const PAGE = PageId.parse("01950000-0000-7000-8000-000000000101");

function thread(n: number, extra: Partial<Thread> = {}): Thread {
  const id = ThreadId.parse(`01950000-0000-7000-8000-000000000a0${n}`);
  const commentId = CommentId.parse(`01950000-0000-7000-8000-000000000b0${n}`);
  const body = { v: 1 as const, spans: [{ type: "text" as const, text: "Hi" }] };
  const author = { kind: "user" as const, id: USER, clientId: null };
  return {
    id,
    pageId: PAGE,
    blockId: null,
    anchor: { v: 1, kind: "page" },
    lastActivityAt: AT,
    createdBy: USER,
    createdAt: AT,
    resolvedAt: null,
    resolvedBy: null,
    version: 1,
    comments: [{ id: commentId, threadId: id, author, body, createdAt: AT, editedAt: null, deletedAt: null, version: 1 }],
    ...extra,
  };
}

describe("useOpenThreadCount", () => {
  it("counts open page and block threads, without resolved ones and pending deletes", async () => {
    const page = thread(1);
    const threads = [page, thread(2, { blockId: "b1" as Thread["blockId"] }), thread(3, { resolvedAt: AT, resolvedBy: USER })];
    vi.spyOn(commentsApi, "list").mockResolvedValue({ threads, names: {} } as never);
    const ctx = { account: 0, userId: USER, pageId: PAGE };
    const { result } = renderHook(() => useOpenThreadCount(PAGE));
    await act(() => commentsStore.actions.load(ctx));
    expect(result.current).toBe(2);
    act(() => removeWithUndo(ctx, page.comments[0]!.id));
    expect(result.current).toBe(1);
    act(() => toastStore.getState().at(-1)?.action?.onAction());
    expect(result.current).toBe(2);
    toastStore.clear();
  });
});
