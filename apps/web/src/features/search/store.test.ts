import { PageId, TeamId, UserId, WorkspaceId, type SearchHit, type SearchResponse } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OFFLINE_NOT_CACHED, OfflineError } from "../../common/offline/errors.ts";
import type { SearchApi, SearchRequest } from "./api.ts";
import { createSearchStore, nextActive, OFFLINE_SEARCH_NOTE, resultsKeyOf, SEARCH_DEBOUNCE_MS } from "./store.ts";

const USER_ID = UserId.parse("01950000-0000-7000-8000-000000000001");
const WS_ID = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const TEAM_ID = TeamId.parse("01950000-0000-7000-8000-000000000020");
const CTX = { account: 0, workspaceId: WS_ID, userId: USER_ID };

function makeHit(idSuffix: string, title: string): SearchHit {
  return {
    pageId: PageId.parse(`01950000-0000-7000-8000-${idSuffix.padStart(12, "0")}`),
    title,
    teamId: TEAM_ID,
    parentTitle: null,
    snippet: null,
    updatedAt: "2026-12-09T11:00:00.000Z",
    kind: "page",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("searchStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces rapid setQuery calls within the 150 ms debounce window", async () => {
    const calls: SearchRequest[] = [];
    const api: SearchApi = {
      search: async (req) => {
        calls.push(req);
        return { hits: [makeHit("1", "Roadmap")], nextCursor: null };
      },
    };
    const store = createSearchStore({ api, now: () => new Date("2026-12-09T12:00:00.000Z") });

    store.actions.setQuery("r", CTX);
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50);
    store.actions.setQuery("ro", CTX);
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50);
    store.actions.setQuery("road", CTX);

    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.query.q).toBe("road");
    expect(store.getState().hits.map((h) => h.title)).toEqual(["Roadmap"]);
    expect(store.getState().loading).toBe(false);
  });

  it("ignores stale responses that resolve out of order", async () => {
    const first = deferred<SearchResponse>();
    const second = deferred<SearchResponse>();
    let callCount = 0;

    const api: SearchApi = {
      search: async () => {
        callCount += 1;
        return callCount === 1 ? first.promise : second.promise;
      },
    };
    const store = createSearchStore({ api });

    store.actions.setQuery("alpha", CTX);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    store.actions.setQuery("beta", CTX);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(callCount).toBe(2);

    second.resolve({ hits: [makeHit("2", "Beta")], nextCursor: "c2" });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().hits.map((h) => h.title)).toEqual(["Beta"]);
    expect(store.getState().nextCursor).toBe("c2");

    first.resolve({ hits: [makeHit("1", "Alpha stale")], nextCursor: "c1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().hits.map((h) => h.title)).toEqual(["Beta"]);
    expect(store.getState().nextCursor).toBe("c2");
  });

  it("supports cursor paging via loadMore", async () => {
    const api: SearchApi = {
      search: async (req) => {
        if (req.query.cursor === undefined) {
          return { hits: [makeHit("1", "First")], nextCursor: "cursor-2" };
        }
        return { hits: [makeHit("2", "Second")], nextCursor: null };
      },
    };
    const store = createSearchStore({ api });

    store.actions.setQuery("page", CTX);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    expect(store.getState().hits.map((h) => h.title)).toEqual(["First"]);
    expect(store.getState().nextCursor).toBe("cursor-2");

    await store.actions.loadMore(CTX);
    expect(store.getState().hits.map((h) => h.title)).toEqual(["First", "Second"]);
    expect(store.getState().nextCursor).toBeNull();
  });

  it("uses searchOffline and sets the offline note when offline", async () => {
    const onlineSearch = vi.fn(async () => ({ hits: [], nextCursor: null }));
    const searchOffline = vi.fn(async () => [makeHit("9", "Cached Launch")]);
    let online = false;
    const store = createSearchStore({
      api: { search: onlineSearch },
      searchOffline,
      isOnline: () => online,
    });

    store.actions.setQuery("launch", CTX);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    expect(onlineSearch).not.toHaveBeenCalled();
    expect(searchOffline).toHaveBeenCalledWith({ userId: USER_ID, workspaceId: WS_ID, q: "launch" });
    expect(store.getState().offline).toBe(true);
    expect(store.getState().offlineNote).toBe(OFFLINE_SEARCH_NOTE);
    expect(store.getState().hits.map((h) => h.title)).toEqual(["Cached Launch"]);

    online = true;
    await store.actions.searchNow(CTX);
    expect(store.getState().offline).toBe(false);
    expect(store.getState().offlineNote).toBeNull();
  });

  it("falls back to searchOffline and sets the offline note on OFFLINE_NOT_CACHED", async () => {
    const searchOffline = vi.fn(async () => [makeHit("8", "Offline Fallback")]);
    const store = createSearchStore({
      api: { search: async () => { throw new OfflineError(OFFLINE_NOT_CACHED); } },
      searchOffline,
      isOnline: () => true,
    });

    store.actions.setQuery("fallback", CTX);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(searchOffline).toHaveBeenCalledWith({ userId: USER_ID, workspaceId: WS_ID, q: "fallback" });
    expect(store.getState().offline).toBe(true);
    expect(store.getState().offlineNote).toBe(OFFLINE_SEARCH_NOTE);
    expect(store.getState().error).toBeNull();
    expect(store.getState().hits.map((h) => h.title)).toEqual(["Offline Fallback"]);
  });
});

describe("searchStore reconnect", () => {
  it("re-runs the query when the connection returns, only while the palette is open", async () => {
    const listeners = new Set<() => void>();
    let online = false;
    const search = vi.fn(async () => ({ hits: [makeHit("1", "Roadmap")], nextCursor: null }));
    const store = createSearchStore({
      api: { search },
      searchOffline: async () => [],
      isOnline: () => online,
      debounceMs: 0,
      subscribeOnline: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });

    store.actions.openSearch();
    store.actions.setQuery("road", CTX);
    await new Promise((r) => setTimeout(r, 5));
    expect(store.getState().offlineNote).toBe(OFFLINE_SEARCH_NOTE);

    online = true;
    listeners.forEach((listener) => listener());
    await new Promise((r) => setTimeout(r, 5));
    expect(search).toHaveBeenCalledTimes(1);
    expect(store.getState().offlineNote).toBeNull();

    store.actions.closeSearch();
    expect(listeners.size).toBe(0);
  });
});

describe("searchStore reopen", () => {
  it("searches again, keeps the old hits as stale, and ignores the answer to the older request", async () => {
    const answers = [deferred<SearchResponse>(), deferred<SearchResponse>(), deferred<SearchResponse>()];
    let calls = 0;
    const store = createSearchStore({ api: { search: () => answers[calls++]!.promise }, debounceMs: 0 });
    const titles = () => store.getState().hits.map((h) => h.title);

    store.actions.openSearch();
    store.actions.setQuery("road", CTX);
    await new Promise((r) => setTimeout(r, 1));
    answers[0]!.resolve({ hits: [makeHit("1", "Roadmap")], nextCursor: null });
    await new Promise((r) => setTimeout(r, 1));

    store.actions.closeSearch();
    store.actions.openSearch();
    expect(calls).toBe(2);
    expect(titles()).toEqual(["Roadmap"]);
    expect(store.getState()).toMatchObject({ loading: true, resultsKey: null });

    store.actions.closeSearch();
    store.actions.openSearch();
    answers[2]!.resolve({ hits: [], nextCursor: null });
    answers[1]!.resolve({ hits: [makeHit("1", "Roadmap")], nextCursor: null });
    await new Promise((r) => setTimeout(r, 1));
    expect(titles()).toEqual([]);
    expect(store.getState().loading).toBe(false);
  });
});

describe("searchStore result key", () => {
  it("names the query the hits answer, and drops older hits when the new search fails", async () => {
    vi.useFakeTimers();
    let fail = false;
    const api: SearchApi = {
      search: async () => {
        if (fail) throw new Error("boom");
        return { hits: [makeHit("1", "Roadmap")], nextCursor: null };
      },
    };
    const store = createSearchStore({ api });

    store.actions.setQuery("road", CTX);
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    const answered = resultsKeyOf("road", store.getState().filters);
    expect(store.getState().resultsKey).toBe(answered);

    fail = true;
    store.actions.setQuery("zzz", CTX);
    expect(store.getState().resultsKey).toBe(answered);
    expect(store.getState().resultsQuery).toBe("road");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    expect(store.getState()).toMatchObject({ hits: [], resultsKey: null, resultsQuery: "", error: "boom" });
    vi.useRealTimers();
  });
});

describe("nextActive", () => {
  it("clamps active index within list bounds", () => {
    expect(nextActive(0, 1, 3)).toBe(1);
    expect(nextActive(2, 1, 3)).toBe(2);
    expect(nextActive(0, -1, 3)).toBe(0);
    expect(nextActive(0, 1, 0)).toBe(0);
  });

  it("cuts a pasted query at the server's length limit", () => {
    const store = createSearchStore({ api: { search: async () => ({ hits: [], nextCursor: null }) } });
    store.actions.setQuery("a".repeat(600));
    expect(store.getState().query).toHaveLength(200);
  });
});
