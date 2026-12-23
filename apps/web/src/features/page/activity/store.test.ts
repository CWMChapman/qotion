import { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../common/api/index.ts";
import {
  PageActivityResponseSchema,
  type ActivityApi,
  type ActivityContext,
  type PageActivityItem,
} from "./api.ts";
import { createActivityStore, formatActivityAction, formatActor } from "./store.ts";

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const PAGE = PageId.parse("01950000-0000-7000-8000-000000000020");
const CTX: ActivityContext = { account: 0, userId: USER, workspaceId: WS };

function makeItem(seq: number, actor: PageActivityItem["actor"], verb = "page.updated"): PageActivityItem {
  return {
    seq,
    at: "2026-12-09T10:00:00.000Z",
    verb,
    actor,
  };
}

describe("activity store", () => {
  it("loads the first page and appends on loadMore using nextBefore", async () => {
    const first = makeItem(10, { kind: "user", userId: USER, name: "Ada", clientName: null });
    const second = makeItem(9, { kind: "agent", userId: USER, name: "Ann", clientName: "Claude" });
    const third = makeItem(8, { kind: "system", userId: null, name: null, clientName: null });

    const list = vi
      .fn<ActivityApi["list"]>()
      .mockResolvedValueOnce({ items: [first, second], nextBefore: 9 })
      .mockResolvedValueOnce({ items: [third], nextBefore: null });

    const store = createActivityStore({ api: { list } });
    await store.actions.load(PAGE, CTX);

    expect(store.getState().items).toEqual([first, second]);
    expect(store.getState().nextBefore).toBe(9);
    expect(store.getState().loading).toBe(false);

    await store.actions.loadMore();

    expect(list).toHaveBeenNthCalledWith(1, CTX, PAGE);
    expect(list).toHaveBeenNthCalledWith(2, CTX, PAGE, { before: 9 });
    expect(store.getState().items).toEqual([first, second, third]);
    expect(store.getState().nextBefore).toBeNull();
    expect(store.getState().loadingMore).toBe(false);
  });

  it("drops anchor-heal rows from every page of results", async () => {
    const actor = { kind: "user", userId: USER, name: "Ada", clientName: null } as const;
    const shown = makeItem(10, actor);
    const list = vi
      .fn<ActivityApi["list"]>()
      .mockResolvedValueOnce({ items: [shown, makeItem(9, actor, "thread.anchors_healed")], nextBefore: 9 })
      .mockResolvedValueOnce({ items: [makeItem(8, actor, "thread.anchors_healed")], nextBefore: null });

    const store = createActivityStore({ api: { list } });
    await store.actions.load(PAGE, CTX);
    await store.actions.loadMore();

    expect(store.getState().items).toEqual([shown]);
  });

  it("does not fetch on loadMore when nextBefore is null", async () => {
    const list = vi.fn<ActivityApi["list"]>().mockResolvedValue({ items: [], nextBefore: null });
    const store = createActivityStore({ api: { list } });

    await store.actions.load(PAGE, CTX);
    await store.actions.loadMore();

    expect(list).toHaveBeenCalledTimes(1);
  });

  it("surfaces API errors without losing existing items on loadMore", async () => {
    const first = makeItem(5, { kind: "user", userId: USER, name: "Ada", clientName: null });
    const list = vi
      .fn<ActivityApi["list"]>()
      .mockResolvedValueOnce({ items: [first], nextBefore: 5 })
      .mockRejectedValueOnce(new ApiError("FORBIDDEN", "Access denied", { status: 403 }));

    const store = createActivityStore({ api: { list } });
    await store.actions.load(PAGE, CTX);
    await store.actions.loadMore();

    expect(store.getState().items).toEqual([first]);
    expect(store.getState().error).toBe("Access denied");
    expect(store.getState().loadingMore).toBe(false);
  });

  it("formats agent, system, user, and unknown actor kinds", () => {
    const parsedUnknown = PageActivityResponseSchema.parse({
      items: [
        {
          seq: 1,
          at: "2026-12-09T10:00:00.000Z",
          verb: "page.updated",
          actor: { kind: "future_bot", userId: null, name: "Bot", clientName: "X" },
        },
      ],
      nextBefore: null,
    });

    expect(formatActor({ kind: "agent", userId: USER, name: "Ann", clientName: "Claude" })).toBe("Ann via Claude");
    expect(formatActor({ kind: "system", userId: null, name: null, clientName: null })).toBe("System");
    expect(formatActor({ kind: "user", userId: USER, name: "Ada", clientName: null })).toBe("Ada");
    expect(formatActor({ kind: "unknown", userId: null, name: null, clientName: null })).toBe("Unknown");
    const [firstUnknown] = parsedUnknown.items;
    expect(firstUnknown).toBeDefined();
    if (firstUnknown !== undefined) {
      expect(formatActor(firstUnknown.actor)).toBe("Unknown");
    }
  });

  it("formats activity verbs and changed property names with an unknown-verb fallback", () => {
    expect(formatActivityAction({ verb: "row.updated", changed: ["Status", "Owner"] })).toBe("changed Status, Owner");
    expect(formatActivityAction({ verb: "page.updated", changed: ["title"] })).toBe("updated title");
    expect(formatActivityAction({ verb: "page.created" })).toBe("created this page");
    expect(formatActivityAction({ verb: "future.verb" })).toBe("future.verb");
  });
});
