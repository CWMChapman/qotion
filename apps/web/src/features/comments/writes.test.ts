import {
  CommentId,
  type HealAnchorsResponse,
  PageId,
  ThreadId,
  ThreadResponse,
  ThreadsResponse,
  UserId,
} from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import type { CommentsApi } from "./api.ts";
import { createCommentsStore } from "./store.ts";
import type { CommentsContext } from "./types.ts";

const AT = "2026-12-09T11:00:00.000Z";
const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const PAGE = PageId.parse("01950000-0000-7000-8000-000000000030");
const CTX: CommentsContext = { account: 0, userId: USER, pageId: PAGE };
const THREAD = ThreadId.parse("01950000-0000-7000-8000-000000000a01");
const COMMENT = CommentId.parse("01950000-0000-7000-8000-000000000a02");
const POS = { fmt: "y13", b64: "AAABBBCCC" } as const;
const RANGE = { v: 1, kind: "range", start: POS, end: POS, blockId: "blk_1", quote: "ship it" } as const;
const BODY = { v: 1, spans: [{ type: "text" as const, text: "Looks good" }] } as const;
const HEAL = { threadId: THREAD, version: 1, start: POS, end: POS };

const thread = (version: number) =>
  ThreadResponse.parse({
    thread: {
      id: THREAD,
      pageId: PAGE,
      blockId: "blk_1",
      anchor: RANGE,
      createdBy: USER,
      createdAt: AT,
      lastActivityAt: AT,
      resolvedAt: null,
      resolvedBy: null,
      version,
      comments: [
        { id: COMMENT, threadId: THREAD, author: { kind: "user", id: USER, clientId: null }, body: BODY, createdAt: AT, editedAt: null, deletedAt: null, version: 1 },
      ],
    },
  }).thread;

const unused = async (): Promise<never> => {
  throw new Error("not used");
};

async function loadedStore(overrides: Partial<CommentsApi>) {
  const api: CommentsApi = {
    list: vi.fn(async () => ThreadsResponse.parse({ threads: [thread(1)] })),
    createThread: unused,
    healAnchors: unused,
    reply: unused,
    edit: unused,
    remove: unused,
    resolve: unused,
    mentionable: unused,
    ...overrides,
  };
  const store = createCommentsStore({ api, isOnline: () => true });
  await store.actions.load(CTX);
  return { api, store };
}

describe("comment writes: anchors", () => {
  it("does not re-send a heal the server refused until the doc changes", async () => {
    const refused: HealAnchorsResponse = {
      results: [{ threadId: THREAD, status: "rejected", code: "ANCHOR_HEAL_REFUSED", details: { reason: "healthy" } }],
    };
    const healAnchors = vi.fn(async () => refused);
    const { store } = await loadedStore({ healAnchors });

    await store.actions.healAnchors([HEAL]);
    await store.actions.healAnchors([HEAL]);
    expect(healAnchors).toHaveBeenCalledTimes(1);
    expect(store.getState().healRefused.has(THREAD)).toBe(true);
    expect(store.getState().error).toBeNull();

    store.actions.clearHealRefusals();
    await store.actions.healAnchors([HEAL]);
    expect(healAnchors).toHaveBeenCalledTimes(2);
  });

  it("does not re-send a call that failed for good until the refusals are cleared", async () => {
    const healAnchors = vi.fn(async (): Promise<HealAnchorsResponse> => {
      throw new ApiError("PAGE_TRASHED", "trashed", { status: 409 });
    });
    const { api, store } = await loadedStore({ healAnchors });

    await store.actions.healAnchors([HEAL]);
    await store.actions.healAnchors([HEAL]);
    expect(healAnchors).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledTimes(1);

    store.actions.clearHealRefusals();
    await store.actions.healAnchors([HEAL]);
    expect(healAnchors).toHaveBeenCalledTimes(2);
  });

  it.each([429, 503])("sends the heal again after a %i", async (status) => {
    const healAnchors = vi.fn(async (): Promise<HealAnchorsResponse> => {
      throw new ApiError("INTERNAL", "later", { status });
    });
    const { store } = await loadedStore({ healAnchors });

    await store.actions.healAnchors([HEAL]);
    await store.actions.healAnchors([HEAL]);
    expect(healAnchors).toHaveBeenCalledTimes(2);
  });

  it("sends each thread once, keeping the last item", async () => {
    const healAnchors = vi.fn(async () => ({ results: [] }));
    const { store } = await loadedStore({ healAnchors });

    await store.actions.healAnchors([HEAL, { ...HEAL, version: 2 }]);
    expect(healAnchors).toHaveBeenCalledWith(CTX, [{ ...HEAL, version: 2 }], expect.any(String));
  });

  it("restores the thread's last activity when a reply fails", async () => {
    const reply = vi.fn(async () => {
      throw new ApiError("INTERNAL", "boom", { status: 500 });
    });
    const { store } = await loadedStore({ reply });

    await expect(store.actions.reply(THREAD, { v: 1, spans: [...BODY.spans] })).resolves.toBe(false);
    expect(store.getState().threads[0]?.lastActivityAt).toBe(AT);
    expect(store.getState().threads[0]?.comments).toHaveLength(1);
  });

  it.each(["healed", "stale"] as const)("takes the server's thread from a %s result", async (status) => {
    const healAnchors = vi.fn(async () => ({ results: [{ threadId: THREAD, status, thread: thread(2) }] }));
    const { store } = await loadedStore({ healAnchors });

    await store.actions.healAnchors([HEAL]);
    expect(store.getState().threads.map((t) => t.version)).toEqual([2]);
    expect(store.getState().healRefused.size).toBe(0);
  });

  it("keeps the composer's text when the selection is gone, and says so", async () => {
    const createThread = vi.fn(async () => {
      throw new ApiError("ANCHOR_TEXT_GONE", "gone", { status: 409 });
    });
    const { store } = await loadedStore({ createThread });

    await expect(store.actions.createThread({ anchor: RANGE, body: { v: 1, spans: [...BODY.spans] } })).resolves.toBe(false);
    expect(createThread).toHaveBeenCalledWith(CTX, expect.objectContaining({ anchor: RANGE }), expect.any(String));
    expect(store.getState().threads).toHaveLength(1);
    expect(store.getState().error?.code).toBe("ANCHOR_TEXT_GONE");
    expect(store.getState().error?.message).toContain("page comment");
  });
});
