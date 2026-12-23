import {
  type DeletePageResponse,
  type PageId,
  type PageSummary,
  type RestorePageResponse,
  type TrashItem,
  type TrashList,
  TeamId,
  UserId,
  WorkspaceId,
  PageId as PageIdSchema,
} from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { OFFLINE_UNSUPPORTED, OfflineError } from "../../common/offline/errors.ts";
import type { TrashApi } from "./api.ts";
import { createTrashStore, type TrashContext } from "./store.ts";

const AT = "2026-12-09T11:00:00.000Z";
const WS_ID = WorkspaceId.parse("01950000-0000-7000-8000-0000000000aa");
const USER_ID = UserId.parse("01950000-0000-7000-8000-000000000001");
const TEAM_ID = TeamId.parse("01950000-0000-7000-8000-000000000020");
const CTX: TrashContext = { account: 0, userId: USER_ID, workspaceId: WS_ID };

function pageId(suffix: string): PageId {
  return PageIdSchema.parse(`01950000-0000-7000-8000-${suffix.padStart(12, "0")}`);
}

const PAGE_A = pageId("1");
const PAGE_B = pageId("2");
const CHILD_A = pageId("3");

function trashItem(id: PageId, title: string): TrashItem {
  return { id, title, teamId: TEAM_ID, trashedAt: AT, trashedBy: USER_ID, parentTitle: null };
}

function summary(id: PageId, title: string): PageSummary {
  return {
    id,
    workspaceId: WS_ID,
    teamId: TEAM_ID,
    parentType: "team",
    parentPageId: null,
    collectionId: null,
    title,
    icon: null,
    position: "a0",
    version: 1,
    createdBy: USER_ID,
    updatedAt: AT,
    trashedAt: null,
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

interface FakeApiOptions {
  restore?: (pageId: PageId) => Promise<RestorePageResponse>;
  deleteForever?: (pageId: PageId) => Promise<DeletePageResponse>;
}

interface FakeApiCalls {
  listTrash: number;
  restore: PageId[];
  deleteForever: PageId[];
}

function makeApi(options: FakeApiOptions = {}): { api: TrashApi; calls: FakeApiCalls } {
  const calls: FakeApiCalls = { listTrash: 0, restore: [], deleteForever: [] };
  const api: TrashApi = {
    listTrash: async () => {
      calls.listTrash += 1;
      return { items: [trashItem(PAGE_A, "Launch plan"), trashItem(PAGE_B, "Old notes")], nextCursor: null };
    },
    searchTrash: async () => ({ hits: [], nextCursor: null }),
    restore: async ({ pageId }) => {
      calls.restore.push(pageId);
      if (options.restore !== undefined) return options.restore(pageId);
      return { page: summary(pageId, "Launch plan"), restoredIds: [pageId], restoredTo: "original" };
    },
    deleteForever: async ({ pageId }) => {
      calls.deleteForever.push(pageId);
      if (options.deleteForever !== undefined) return options.deleteForever(pageId);
      return { deletedIds: [pageId, CHILD_A] };
    },
  };
  return { api, calls };
}

async function loadedStore(options: FakeApiOptions = {}) {
  const fake = makeApi(options);
  const store = createTrashStore({ api: fake.api });
  await store.actions.load(CTX);
  return { ...fake, store };
}

function ids(store: { getState(): { entries: readonly { id: PageId }[] } }): PageId[] {
  return store.getState().entries.map((entry) => entry.id);
}

describe("trashStore restore", () => {
  it.each([
    { name: "removes the row optimistically and keeps it removed on success", failing: false },
    { name: "removes the row optimistically and rolls it back on error", failing: true },
  ])("$name", async ({ failing }) => {
    const request = deferred<RestorePageResponse>();
    const { store, calls } = await loadedStore({ restore: () => request.promise });
    expect(ids(store)).toEqual([PAGE_A, PAGE_B]);

    const action = store.actions.restore(PAGE_A, CTX);
    // Optimistic remove happens before the server answers.
    expect(ids(store)).toEqual([PAGE_B]);
    expect(store.getState().pending).toEqual([PAGE_A]);

    if (failing) {
      request.reject(new ApiError("INTERNAL", "Boom", { status: 500 }));
    } else {
      request.resolve({ page: summary(PAGE_A, "Launch plan"), restoredIds: [PAGE_A], restoredTo: "original" });
    }
    await action;

    expect(calls.restore).toEqual([PAGE_A]);
    expect(store.getState().pending).toEqual([]);
    if (failing) {
      expect(ids(store)).toEqual([PAGE_A, PAGE_B]);
      expect(store.getState().error).toBe("Something went wrong. Please try again.");
    } else {
      expect(ids(store)).toEqual([PAGE_B]);
      expect(store.getState().error).toBeNull();
    }
  });
});

describe("trashStore restore errors", () => {
  const apiError = (code: string) => new ApiError(code, "Page trashed", { status: 409 });
  it.each([
    { err: apiError("PAGE_TRASHED"), error: "Restore “Event Planner” first", kept: true },
    { err: apiError("NOT_FOUND"), error: "That page no longer exists", kept: true },
    { err: apiError("NOT_TRASHED"), error: null, kept: false },
    { err: apiError("SOMETHING_NEW"), error: "Something went wrong. Please try again.", kept: true },
    { err: apiError("NETWORK"), error: "You're offline — this needs a connection", kept: true },
    { err: new OfflineError(OFFLINE_UNSUPPORTED), error: "You're offline — this needs a connection", kept: true },
  ])("maps $err.code", async ({ err, error, kept }) => {
    const fake = makeApi({ restore: () => Promise.reject(err) });
    const items = [{ ...trashItem(PAGE_A, "A row"), parentTitle: "Event Planner" }];
    const store = createTrashStore({ api: { ...fake.api, listTrash: async () => ({ items, nextCursor: null }) } });
    await store.actions.load(CTX);

    await store.actions.restore(PAGE_A, CTX);

    expect(store.getState().error).toBe(error);
    expect(ids(store)).toEqual(kept ? [PAGE_A] : []);
    expect(store.getState().pending).toEqual([]);
  });
});

describe("trashStore deleteForever", () => {
  it("removes the row on success and does not refetch the trash list", async () => {
    const request = deferred<DeletePageResponse>();
    const { store, calls } = await loadedStore({ deleteForever: () => request.promise });
    expect(calls.listTrash).toBe(1);
    expect(ids(store)).toEqual([PAGE_A, PAGE_B]);

    const action = store.actions.deleteForever(PAGE_A, CTX);
    expect(ids(store)).toEqual([PAGE_B]);
    expect(store.getState().pending).toEqual([PAGE_A]);

    request.resolve({ deletedIds: [PAGE_A, CHILD_A] });
    await action;

    expect(calls.deleteForever).toEqual([PAGE_A]);
    expect(calls.listTrash).toBe(1);
    expect(ids(store)).toEqual([PAGE_B]);
    expect(store.getState().pending).toEqual([]);
    expect(store.getState().error).toBeNull();
    expect(store.getState().notice).toBe("Deleted 2 pages forever.");
  });
});

describe("trashStore refresh", () => {
  it("leaves loading, error and notice unchanged", async () => {
    const { store, calls } = await loadedStore();
    await store.actions.deleteForever(PAGE_A, CTX);
    const seen: boolean[] = [];
    store.subscribe(() => seen.push(store.getState().loading));

    await store.actions.refresh(CTX);

    expect(calls.listTrash).toBe(2);
    expect(seen).not.toContain(true);
    expect(store.getState()).toMatchObject({ loading: false, error: null, notice: "Deleted 2 pages forever." });
  });

  it("keeps a row removed while its restore is in flight", async () => {
    const request = deferred<RestorePageResponse>();
    const { store } = await loadedStore({ restore: () => request.promise });
    const action = store.actions.restore(PAGE_A, CTX);

    await store.actions.refresh(CTX);

    expect(ids(store)).toEqual([PAGE_B]);
    request.resolve({ page: summary(PAGE_A, "Launch plan"), restoredIds: [PAGE_A], restoredTo: "original" });
    await action;
  });

  it("does nothing while a debounced search is pending", async () => {
    const { store, calls } = await loadedStore();
    store.actions.setQuery("plan", CTX);

    await store.actions.refresh(CTX);

    expect(calls.listTrash).toBe(1);
    expect(store.getState()).toMatchObject({ searching: true, loading: false });
    store.actions.reset();
  });

  it("keeps every loaded page, including one still loading", async () => {
    const more = deferred<TrashList>();
    const second: TrashList = { items: [trashItem(PAGE_B, "Old notes")], nextCursor: null };
    let slow = true;
    const api: TrashApi = {
      ...makeApi().api,
      listTrash: async ({ cursor }) => {
        if (cursor === undefined) return { items: [trashItem(PAGE_A, "Launch plan")], nextCursor: "next" };
        return slow ? more.promise : second;
      },
    };
    const store = createTrashStore({ api });
    await store.actions.load(CTX);
    const loading = store.actions.loadMore(CTX);

    await store.actions.refresh(CTX);
    slow = false;
    more.resolve(second);
    await loading;

    expect(ids(store)).toEqual([PAGE_A, PAGE_B]);
    expect(store.getState()).toMatchObject({ loadingMore: false, nextCursor: null });
  });
});
