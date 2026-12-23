import {
  type Comment,
  type CommentBody,
  type CommentId,
  CommentId as CommentIdSchema,
  MentionableResponse,
  type MentionableUser,
  type Thread,
  ThreadId as ThreadIdSchema,
  ThreadResponse,
  ThreadsResponse,
  type ThreadId,
  UserId,
  PageId,
  CommentResponse,
} from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import type { CommentsApi } from "./api.ts";
import { createCommentsStore, MENTION_DEBOUNCE_MS } from "./store.ts";
import type { CommentsContext } from "./types.ts";

const AT = "2026-12-09T11:00:00.000Z";
const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const PAGE = PageId.parse("01950000-0000-7000-8000-000000000030");
const CTX: CommentsContext = { account: 0, userId: USER, pageId: PAGE };
const BODY: CommentBody = { v: 1, spans: [{ type: "text", text: "Looks good" }] };
const SERVER_THREAD_ID = ThreadIdSchema.parse("01950000-0000-7000-8000-000000000a01");
const SERVER_COMMENT_ID = CommentIdSchema.parse("01950000-0000-7000-8000-000000000a02");

function serverComment(id: CommentId, threadId: ThreadId): Comment {
  return { id, threadId, author: { kind: "user", id: USER, clientId: null }, body: BODY, createdAt: AT, editedAt: null, deletedAt: null, version: 1 };
}

function serverThread(): Thread {
  return {
    id: SERVER_THREAD_ID,
    pageId: PAGE,
    blockId: null,
    anchor: { v: 1, kind: "page" },
    createdBy: USER,
    createdAt: AT,
    lastActivityAt: AT,
    resolvedAt: null,
    resolvedBy: null,
    version: 1,
    comments: [serverComment(SERVER_COMMENT_ID, SERVER_THREAD_ID)],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fakeApi(overrides: Partial<CommentsApi> = {}): CommentsApi {
  return {
    list: vi.fn(async () => ThreadsResponse.parse({ threads: [] })),
    createThread: vi.fn(async () => ThreadResponse.parse({ thread: serverThread() })),
    reply: vi.fn(async () => CommentResponse.parse({ comment: serverComment(SERVER_COMMENT_ID, SERVER_THREAD_ID) })),
    edit: vi.fn(async () => CommentResponse.parse({ comment: serverComment(SERVER_COMMENT_ID, SERVER_THREAD_ID) })),
    remove: vi.fn(async () => undefined),
    resolve: vi.fn(async () => ThreadResponse.parse({ thread: serverThread() })),
    mentionable: vi.fn(async () => MentionableResponse.parse({ users: [] })),
    healAnchors: vi.fn(async () => ({ results: [] })),
    ...overrides,
  };
}

// Fixed ids handed out in call order.
function sequentialIds(values: readonly string[]): () => string {
  let index = 0;
  return () => {
    const value = values[index];
    index += 1;
    if (value === undefined) throw new Error("ran out of test ids");
    return value;
  };
}

const CMID = "01950000-0000-7000-8000-0000000000c1";
const TEMP_THREAD = "01950000-0000-7000-8000-0000000000d1";
const TEMP_COMMENT = "01950000-0000-7000-8000-0000000000d2";

// Order matters: a thread write mints the thread id, the temp comment id, then the mutation id.
function storeWith(api: CommentsApi, ids: readonly string[] = [TEMP_THREAD, TEMP_COMMENT, CMID]) {
  return createCommentsStore({ api, newId: sequentialIds(ids), now: () => new Date(AT), isOnline: () => true, debounceMs: MENTION_DEBOUNCE_MS });
}

describe("comments store: optimistic writes", () => {
  it("shows an optimistic thread before the server answers, then swaps in the server copy", async () => {
    const pending = deferred<ReturnType<typeof ThreadResponse.parse>>();
    const api = fakeApi({ createThread: vi.fn(() => pending.promise) });
    const store = storeWith(api);
    await store.actions.load(CTX);

    const write = store.actions.createThread({ body: BODY });
    expect(store.getState().threads).toHaveLength(1);
    expect(store.getState().threads[0]?.comments[0]?.body).toEqual(BODY);

    pending.resolve(ThreadResponse.parse({ thread: serverThread() }));
    await write;
    expect(store.getState().threads.map((t) => t.id)).toEqual([SERVER_THREAD_ID]);
    expect(api.createThread).toHaveBeenCalledWith(CTX, { blockId: undefined, anchor: undefined, body: BODY }, CMID);
  });

  it("rolls back on an HTTP error, resolves false and surfaces a readable message", async () => {
    const api = fakeApi({
      createThread: vi.fn(async () => {
        throw new ApiError("FORBIDDEN", "You cannot comment on this page", { status: 403 });
      }),
    });
    const store = storeWith(api);
    await store.actions.load(CTX);

    await expect(store.actions.createThread({ body: BODY })).resolves.toBe(false);
    expect(store.getState().threads).toEqual([]);
    expect(store.getState().error).toEqual({ code: "FORBIDDEN", message: "Couldn't post the comment. Try again." });
  });

  it("refuses writes while offline and says they need a connection", async () => {
    const api = fakeApi();
    const store = createCommentsStore({ api, newId: sequentialIds([TEMP_THREAD, TEMP_COMMENT, CMID]), isOnline: () => false });
    await store.actions.load(CTX);

    await expect(store.actions.createThread({ body: BODY })).resolves.toBe(false);
    expect(api.createThread).not.toHaveBeenCalled();
    expect(store.getState().error?.message).toBe("You're offline. Your comment is still in the box.");
    expect(store.getState().threads).toEqual([]);
  });

  it("rolls back an edit to the previous text when the write fails", async () => {
    const existing = serverThread();
    const api = fakeApi({
      list: vi.fn(async () => ThreadsResponse.parse({ threads: [existing] })),
      edit: vi.fn(async () => {
        throw new ApiError("NOT_FOUND", "Comment not found", { status: 404 });
      }),
    });
    const store = storeWith(api);
    await store.actions.load(CTX);
    const edited: CommentBody = { v: 1, spans: [{ type: "text", text: "changed" }] };

    await store.actions.edit(SERVER_COMMENT_ID, edited);
    expect(store.getState().threads[0]?.comments[0]?.body).toEqual(BODY);
    expect(store.getState().error).toEqual({ code: "NOT_FOUND", message: "Couldn't save your edit. Try again." });
  });
});

describe("comments store: anchors", () => {
  it.each([
    { name: "a newer version on a block", anchor: { v: 2, kind: "range" }, blockId: "blk_1", inline: [{ v: 1, kind: "block", blockId: "blk_1" }] },
    { name: "an unknown kind on a block", anchor: { v: 1, kind: "sticky" }, blockId: "blk_1", inline: [{ v: 1, kind: "block", blockId: "blk_1" }] },
    { name: "an unknown kind without a block", anchor: { v: 1, kind: "sticky" }, blockId: null, inline: [] },
  ])("loads a thread with $name as a block or page thread", async ({ anchor, blockId, inline }) => {
    const list = ThreadsResponse.parse({ threads: [{ ...serverThread(), anchor, blockId }] });
    const store = storeWith(fakeApi({ list: vi.fn(async () => list) }));
    await store.actions.load(CTX);

    expect(store.getState().threads).toHaveLength(1);
    expect(store.getState().inlineThreads.map((t) => t.anchor)).toEqual(inline);
  });

  it("refetches when another client heals anchors on the open page", async () => {
    const api = fakeApi();
    const store = storeWith(api);
    await store.actions.load(CTX);

    store.actions.handleEvent({
      type: "event",
      event: "comment.anchors_healed",
      pageId: PAGE,
      threadIds: [SERVER_THREAD_ID],
      seq: 1,
      prev: 0,
      at: AT,
      workspaceId: "01950000-0000-7000-8000-0000000000aa",
      teamId: "01950000-0000-7000-8000-000000000020",
      actor: { kind: "user", id: USER },
    });
    await vi.waitFor(() => expect(vi.mocked(api.list)).toHaveBeenCalledTimes(2));
  });
});

describe("comments store: live sync", () => {
  it("does not refetch for the echo of its own write", async () => {
    const api = fakeApi();
    const store = storeWith(api);
    await store.actions.load(CTX);
    await store.actions.createThread({ body: BODY });
    const listCallsBefore = vi.mocked(api.list).mock.calls.length;

    store.actions.handleEvent({
      type: "event",
      event: "comment.created",
      pageId: PAGE,
      threadId: SERVER_THREAD_ID,
      commentId: SERVER_COMMENT_ID,
      blockId: null,
      clientMutationId: CMID,
      seq: 1,
      prev: 0,
      at: AT,
      workspaceId: "01950000-0000-7000-8000-0000000000aa",
      teamId: "01950000-0000-7000-8000-000000000020",
      actor: { kind: "user", id: USER },
    });
    await Promise.resolve();
    expect(vi.mocked(api.list).mock.calls.length).toBe(listCallsBefore);
    expect(store.getState().threads.map((t) => t.id)).toEqual([SERVER_THREAD_ID]);
  });

  it("refetches the open page on a reset", async () => {
    const api = fakeApi();
    const store = storeWith(api);
    await store.actions.load(CTX);
    store.actions.handleReset();
    await vi.waitFor(() => expect(vi.mocked(api.list)).toHaveBeenCalledTimes(2));
  });
});

describe("comments store: @mention lookup", () => {
  it("debounces three keystrokes within 150 ms into one lookup", () => {
    vi.useFakeTimers();
    try {
      const api = fakeApi();
      const store = storeWith(api);
      void store.actions.load(CTX);
      store.actions.suggest("a");
      store.actions.suggest("an");
      store.actions.suggest("ann");
      vi.advanceTimersByTime(MENTION_DEBOUNCE_MS - 1);
      expect(api.mentionable).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(api.mentionable).toHaveBeenCalledTimes(1);
      expect(api.mentionable).toHaveBeenCalledWith(CTX, PAGE, "ann");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the names it sees so mention chips can show them", async () => {
    const anna: MentionableUser = { id: USER, name: "Anna", image: null };
    vi.useFakeTimers();
    try {
      const api = fakeApi({ mentionable: vi.fn(async () => MentionableResponse.parse({ users: [anna] })) });
      const store = storeWith(api);
      void store.actions.load(CTX);
      store.actions.suggest("an");
      vi.advanceTimersByTime(MENTION_DEBOUNCE_MS);
      await vi.waitFor(() => expect(store.getState().mentionable).toEqual([anna]));
      expect(store.getState().names[USER]).toBe("Anna");
    } finally {
      vi.useRealTimers();
    }
  });

  it("seeds author names from loaded threads", async () => {
    const thread = serverThread();
    const withName = {
      ...thread,
      comments: thread.comments.map((c) => ({ ...c, author: { ...c.author, name: "Sam" } })),
    };
    const api = fakeApi({ list: vi.fn(async () => ThreadsResponse.parse({ threads: [withName] })) });
    const store = storeWith(api);
    await store.actions.load(CTX);
    expect(store.getState().names[USER]).toBe("Sam");
  });
});

