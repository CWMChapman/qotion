import { describe, expect, it, vi } from "vitest";
import { OfflineError, OFFLINE_UNSUPPORTED } from "../../common/offline/errors.ts";
import { PROGRESS_DELAY_MS } from "../../common/ui/progressToast.ts";
import { toastStore } from "../../common/ui/index.ts";
import { actionFailureText } from "./actions.ts";
import type { PageId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import type { PageApi, PageContext } from "./api.ts";
import { createPageStore } from "./store.ts";

const PAGE_ID = "01950000-0000-7000-8000-000000000101" as PageId;
const COPY_ID = "01950000-0000-7000-8000-000000000102" as PageId;
const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;
const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010" as WorkspaceId;
const TEAM_ID = "01950000-0000-7000-8000-000000000020" as TeamId;
const CTX: PageContext = { account: 0, userId: USER_ID, workspaceId: WORKSPACE_ID };

function makeDetail(trashedAt: string | null = null) {
  return {
    page: {
      id: PAGE_ID,
      workspaceId: WORKSPACE_ID,
      teamId: TEAM_ID,
      parentType: "team" as const,
      parentPageId: null,
      collectionId: null,
      createdBy: USER_ID,
      title: "Doc",
      icon: null,
      trashedAt,
      position: "a0",
      version: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    breadcrumbs: [],
    canEdit: trashedAt === null,
    isDatabase: false,
  };
}

function makeApi(overrides: Partial<PageApi> = {}): PageApi {
  return {
    get: vi.fn(async () => makeDetail()),
    listTree: vi.fn(async () => ({ teams: [], pages: [] })),
    patchTitle: vi.fn(),
    patchIcon: vi.fn(),
    trash: vi.fn(async () => ({ trashedIds: [PAGE_ID] })),
    restore: vi.fn(async () => ({ page: makeDetail().page, restoredIds: [PAGE_ID], restoredTo: "original" as const })),
    deleteForever: vi.fn(async () => ({ deletedIds: [PAGE_ID] })),
    duplicate: vi.fn(async () => ({ page: { ...makeDetail().page, id: COPY_ID }, copiedIds: [COPY_ID] })),
    move: vi.fn(async () => ({ page: makeDetail().page, movedIds: [PAGE_ID] })),
    ...overrides,
  };
}

describe("pageStore actions", () => {
  it("rebases a stale title save on the new version and keeps the typed title", async () => {
    const fresh = makeDetail();
    // Another field moved the version; a changed title would be someone else's rename.
    fresh.page = { ...fresh.page, version: 5 };
    const patchTitle = vi
      .fn()
      .mockRejectedValueOnce(new ApiError("STALE", "stale", { status: 409 }))
      .mockResolvedValueOnce({ page: { ...fresh.page, title: "Mine", version: 6 } });
    const get = vi.fn().mockResolvedValueOnce(makeDetail()).mockResolvedValue(fresh);
    const store = createPageStore({ api: makeApi({ get, patchTitle }), debounceMs: 0, newId: () => "m" });
    await store.actions.load(PAGE_ID, CTX);
    store.actions.setTitle("Mine");
    await vi.waitFor(() => expect(store.getState().detail?.page.version).toBe(6));
    expect(patchTitle).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Mine", ifMatch: 5 }));
    expect(store.getState().draftTitle).toBe("Mine");
  });

  it("flushes a title still in its debounce window with the keepalive request when the page is hidden", async () => {
    const window = new EventTarget();
    const document = Object.assign(new EventTarget(), { visibilityState: "visible", activeElement: null });
    vi.stubGlobal("window", Object.assign(window, { location: { protocol: "http:", host: "x", pathname: "/" } }));
    vi.stubGlobal("document", document);
    const patchTitleKeepalive = vi.fn(async () => ({ page: { ...makeDetail().page, title: "Typed", version: 2 } }));
    const patchTitle = vi.fn();
    const sources = {
      tree: { getState: () => ({ pages: {}, lastTrashed: null }), subscribe: () => () => {} },
      socket: () => null,
      isTitleFocused: () => false,
    };
    const store = createPageStore({ api: makeApi({ patchTitle, patchTitleKeepalive }), sources, newId: () => "m" });
    await store.actions.load(PAGE_ID, CTX);
    store.actions.setTitle("Typed");
    window.dispatchEvent(new Event("pagehide"));
    expect(patchTitleKeepalive).toHaveBeenCalledWith(expect.objectContaining({ title: "Typed", ifMatch: undefined }));
    expect(patchTitle).not.toHaveBeenCalled();
    store.actions.reset();
    vi.unstubAllGlobals();
  });

  it("keeps the version check when the tab is only hidden", async () => {
    const window = new EventTarget();
    const document = Object.assign(new EventTarget(), { visibilityState: "visible", activeElement: null });
    vi.stubGlobal("window", Object.assign(window, { location: { protocol: "http:", host: "x", pathname: "/" } }));
    vi.stubGlobal("document", document);
    const patchTitleKeepalive = vi.fn(async () => ({ page: { ...makeDetail().page, title: "Typed", version: 2 } }));
    const sources = {
      tree: { getState: () => ({ pages: {}, lastTrashed: null }), subscribe: () => () => {} },
      socket: () => null,
      isTitleFocused: () => false,
    };
    const store = createPageStore({ api: makeApi({ patchTitleKeepalive }), sources, newId: () => "m" });
    await store.actions.load(PAGE_ID, CTX);
    store.actions.setTitle("Typed");
    document.visibilityState = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(patchTitleKeepalive).toHaveBeenCalledWith(expect.objectContaining({ title: "Typed", ifMatch: 1 }));
    store.actions.reset();
    vi.unstubAllGlobals();
  });

  it("says it is offline when duplicate or trash cannot reach the server", async () => {
    const offline = vi.fn(async () => {
      throw new OfflineError(OFFLINE_UNSUPPORTED);
    });
    const store = createPageStore({ api: makeApi({ duplicate: offline, trash: offline }), newId: () => "m3" });
    await store.actions.load(PAGE_ID, CTX);
    const show = vi.spyOn(toastStore, "show");
    const text = "You're offline — this needs a connection";

    expect(await store.actions.duplicate(PAGE_ID)).toBeNull();
    expect(show).toHaveBeenLastCalledWith({ message: text });
    expect(await store.actions.trash(PAGE_ID)).toBe(false);
    expect(actionFailureText("Couldn't move the page to Trash", store.getState().error)).toBe(text);
    show.mockRestore();
    toastStore.clear();
  });

  it("shows the Duplicating toast only for a request that is still pending after a moment", async () => {
    const store = createPageStore({ api: makeApi(), newId: () => "m4" });
    await store.actions.load(PAGE_ID, CTX);
    const show = vi.spyOn(toastStore, "show");
    // Fails before the delay: the failure toast is the only one.
    const refused = createPageStore({
      api: makeApi({ duplicate: vi.fn(async () => Promise.reject(new ApiError("NETWORK", "x", { status: 0 }))) }),
      newId: () => "m5",
    });
    await refused.actions.load(PAGE_ID, CTX);
    await refused.actions.duplicate(PAGE_ID);
    expect(show.mock.calls.map(([toast]) => toast.message)).toEqual(["You're offline — this needs a connection"]);

    toastStore.clear();
    vi.useFakeTimers();
    let fail: (err: Error) => void = () => {};
    const slow = createPageStore({
      api: makeApi({ duplicate: vi.fn(() => new Promise<never>((_, reject) => (fail = reject))) }),
      newId: () => "m6",
    });
    await slow.actions.load(PAGE_ID, CTX);
    const done = slow.actions.duplicate(PAGE_ID);
    await vi.advanceTimersByTimeAsync(PROGRESS_DELAY_MS);
    expect(toastStore.getState().map((toast) => toast.message)).toEqual(["Duplicating…"]);
    fail(new Error("boom"));
    await done;
    expect(toastStore.getState().map((toast) => toast.message)).toEqual(["Couldn't duplicate the page"]);
    vi.useRealTimers();
    show.mockRestore();
    toastStore.clear();
  });

  it("duplicates, moves, restores, and deletes forever", async () => {
    const api = makeApi();
    const store = createPageStore({ api, newId: () => "m2" });
    await store.actions.load(PAGE_ID, CTX);

    expect(await store.actions.duplicate(PAGE_ID)).toBe(COPY_ID);
    expect(await store.actions.move(PAGE_ID, { teamId: TEAM_ID, parentPageId: null, afterId: null })).toBe(true);
    expect(await store.actions.restore(PAGE_ID)).toBe(true);
    expect(await store.actions.deleteForever(PAGE_ID)).toBe(true);
  });
});
