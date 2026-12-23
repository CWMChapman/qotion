import { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_RECENTS,
  type KeyValueStorage,
  listRecents,
  liveRecents,
  markRecentsInTree,
  recentGroup,
  recentsKey,
  recordRecentPage,
  setRecentDetail,
  subscribeRecents,
} from "./recents.ts";

function fakeStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const USER_1 = UserId.parse("01950000-0000-7000-8000-000000000001");
const USER_2 = UserId.parse("01950000-0000-7000-8000-000000000002");
const WS_1 = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const WS_2 = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");

function pageId(n: number): PageId {
  return PageId.parse(`01950000-0000-7000-8000-${String(n).padStart(12, "0")}`);
}

describe("recents", () => {
  it("caps at 20 entries and keeps newest first", () => {
    const storage = fakeStorage();
    for (let i = 1; i <= 25; i += 1) {
      recordRecentPage(
        { userId: USER_1, workspaceId: WS_1, pageId: pageId(i), title: `Page ${i}` },
        storage,
      );
    }
    const items = listRecents(USER_1, WS_1, storage);
    expect(items).toHaveLength(MAX_RECENTS);
    expect(items[0]?.pageId).toBe(pageId(25));
    expect(items[19]?.pageId).toBe(pageId(6));
  });

  it("dedupes repeated visits to the same page and moves it to the front", () => {
    const storage = fakeStorage();
    recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(1), title: "First" }, storage);
    recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(2), title: "Second" }, storage);
    recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(1), title: "First updated" }, storage);

    const items = listRecents(USER_1, WS_1, storage);
    expect(items.map((x) => [x.pageId, x.title])).toEqual([
      [pageId(1), "First updated"],
      [pageId(2), "Second"],
    ]);
  });

  it("isolates recents per user and filters by workspace", () => {
    const storage = fakeStorage();
    recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(1), title: "U1 W1" }, storage);
    recordRecentPage({ userId: USER_1, workspaceId: WS_2, pageId: pageId(2), title: "U1 W2" }, storage);
    recordRecentPage({ userId: USER_2, workspaceId: WS_1, pageId: pageId(3), title: "U2 W1" }, storage);

    expect(listRecents(USER_1, WS_1, storage).map((x) => x.title)).toEqual(["U1 W1"]);
    expect(listRecents(USER_1, WS_2, storage).map((x) => x.title)).toEqual(["U1 W2"]);
    expect(listRecents(USER_2, WS_1, storage).map((x) => x.title)).toEqual(["U2 W1"]);
  });

  it("discards corrupt JSON and invalid Zod payloads", () => {
    const storage = fakeStorage();
    const key = recentsKey(USER_1);

    storage.setItem(key, "{not valid json");
    expect(listRecents(USER_1, WS_1, storage)).toEqual([]);
    expect(storage.getItem(key)).toBeNull();

    storage.setItem(key, JSON.stringify([{ workspaceId: "bad", pageId: "bad", title: 123 }]));
    expect(listRecents(USER_1, WS_1, storage)).toEqual([]);
    expect(storage.getItem(key)).toBeNull();
  });

  it("keeps the visit time, and still reads entries written without one", () => {
    const storage = fakeStorage();
    recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(1), title: "Timed", now: 1234 }, storage);
    expect(listRecents(USER_1, WS_1, storage)[0]?.visitedAt).toBe(1234);

    storage.setItem(recentsKey(USER_1), JSON.stringify([{ workspaceId: WS_1, pageId: pageId(2), title: "Old" }]));
    expect(listRecents(USER_1, WS_1, storage)).toEqual([{ workspaceId: WS_1, pageId: pageId(2), title: "Old" }]);
  });

  it("round-trips the icon, keeps it when a visit omits it, and clears it on null", () => {
    const storage = fakeStorage();
    const visit = (icon?: string | null) =>
      recordRecentPage(
        { userId: USER_1, workspaceId: WS_1, pageId: pageId(1), title: "P", ...(icon === undefined ? {} : { icon }) },
        storage,
      );
    const stored = () => listRecents(USER_1, WS_1, storage)[0];

    visit("🚀");
    expect(stored()?.icon).toBe("🚀");
    visit();
    expect(stored()?.icon).toBe("🚀");
    visit(null);
    expect(stored()).not.toHaveProperty("icon");
  });

  it("round-trips a row's parent title and keeps it across a revisit", () => {
    const storage = fakeStorage();
    const visit = () => recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(1), title: "Row" }, storage);
    visit();
    setRecentDetail(USER_1, { pageId: pageId(1), title: "Row", parentTitle: "Tasks", icon: null }, storage);
    visit();
    expect(listRecents(USER_1, WS_1, storage)[0]).toMatchObject({ title: "Row", parentTitle: "Tasks" });
  });

  it("tells subscribers about writes, and not about a no-op detail update", () => {
    const storage = fakeStorage();
    const listener = vi.fn();
    const unsubscribe = subscribeRecents(listener);
    const detail = { pageId: pageId(1), title: "Row", parentTitle: "Tasks", icon: null };

    recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(1), title: "Row" }, storage);
    expect(listener).toHaveBeenCalledTimes(1);
    setRecentDetail(USER_1, detail, storage);
    expect(listener).toHaveBeenCalledTimes(2);
    setRecentDetail(USER_1, detail, storage);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("drops a page that left the loaded tree, and keeps rows that were never in it", () => {
    const storage = fakeStorage();
    const visit = (n: number) => recordRecentPage({ userId: USER_1, workspaceId: WS_1, pageId: pageId(n), title: `P${n}` }, storage);
    visit(1);
    visit(2);
    markRecentsInTree(USER_1, (id) => id === pageId(1), storage);
    visit(1);
    const entries = listRecents(USER_1, WS_1, storage);

    expect(liveRecents(entries, { loaded: true, pages: {} }).map((e) => e.title)).toEqual(["P2"]);
    expect(liveRecents(entries, { loaded: false, pages: {} })).toHaveLength(2);
    expect(liveRecents(entries, { loaded: true, pages: { [pageId(1)]: {} } })).toHaveLength(2);
  });

  it("groups visits since local midnight under Today", () => {
    const now = new Date(2026, 11, 10, 15).getTime();
    expect(recentGroup(new Date(2026, 11, 10, 0, 1).getTime(), now)).toBe("Today");
    expect(recentGroup(new Date(2026, 11, 9, 23, 59).getTime(), now)).toBe("Earlier");
    expect(recentGroup(undefined, now)).toBe("Earlier");
  });
});
