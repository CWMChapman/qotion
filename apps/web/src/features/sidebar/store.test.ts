import {
  PageId,
  TeamId,
  UserId,
  ViewId,
  WorkspaceId,
  type PageResponse,
  type PageSummary,
  type PageTree,
} from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import type { Socket, SocketEvent, SocketNotice, SocketStatus } from "../../common/realtime/index.ts";
import type {
  CreatePageRequest,
  MovePageRequest,
  RenamePageRequest,
  SidebarApi,
  TrashPageRequest,
} from "./api.ts";
import { writeCollections } from "./cache.ts";
import { createSidebarStore } from "./store.ts";

const AT = "2026-12-09T11:00:00.000Z";
const WORKSPACE = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const TEAM = TeamId.parse("01950000-0000-7000-8000-000000000020");
const OTHER_TEAM = TeamId.parse("01950000-0000-7000-8000-000000000021");
const USER = UserId.parse("01950000-0000-7000-8000-000000000001");

function pageId(n: number): PageId {
  return PageId.parse(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
}

function summary(id: PageId, overrides: Partial<PageSummary> = {}): PageSummary {
  return {
    id,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    parentType: "team",
    parentPageId: null,
    collectionId: null,
    title: "Page",
    icon: null,
    position: "a0",
    version: 1,
    createdBy: USER,
    updatedAt: AT,
    trashedAt: null,
    ...overrides,
  };
}

function pageEvent(overrides: Record<string, unknown>): SocketEvent {
  return {
    type: "event",
    seq: 1,
    prev: 0,
    at: AT,
    workspaceId: WORKSPACE,
    teamId: TEAM,
    actor: { kind: "user", id: USER },
    ...overrides,
  } as SocketEvent;
}

interface FakeApi extends SidebarApi {
  calls: {
    tree: number;
    create: CreatePageRequest[];
    rename: RenamePageRequest[];
    move: MovePageRequest[];
    trash: TrashPageRequest[];
  };
  setTree(pages: PageSummary[], teams?: PageTree["teams"]): void;
  deferredCreate(): { resolve(value: PageResponse): void };
  failRename: ApiError | null;
}

function fakeApi(initial: PageSummary[]): FakeApi {
  let pages = initial;
  let createPromise: Promise<PageResponse> | null = null;
  let resolveCreate: ((value: PageResponse) => void) | null = null;
  const teams: PageTree["teams"] = [
    { id: TEAM, name: "General", visibility: "open", kind: "team" },
    { id: OTHER_TEAM, name: "Private", visibility: "private", kind: "team" },
  ];
  const calls: FakeApi["calls"] = { tree: 0, create: [], rename: [], move: [], trash: [] };
  const api: FakeApi = {
    calls,
    failRename: null,
    setTree: (next) => {
      pages = next;
    },
    deferredCreate: () => ({
      resolve: (value) => resolveCreate?.(value),
    }),
    tree: async () => {
      calls.tree += 1;
      return { teams, pages };
    },
    create: async (req) => {
      calls.create.push(req);
      if (createPromise === null) createPromise = new Promise((resolve) => (resolveCreate = resolve));
      return createPromise;
    },
    rename: async (req) => {
      calls.rename.push(req);
      if (api.failRename !== null) throw api.failRename;
      return { page: summary(req.pageId, { title: req.title, version: 2 }) };
    },
    move: async (req) => {
      calls.move.push(req);
      return {
        page: summary(req.pageId, {
          teamId: req.input.teamId,
          parentType: req.input.parentPageId === null ? "team" : "page",
          parentPageId: req.input.parentPageId,
          position: "a5",
          version: 2,
        }),
        movedIds: [req.pageId],
      };
    },
    trash: async (req) => {
      calls.trash.push(req);
      return { trashedIds: [req.pageId] };
    },
  };
  return api;
}

function fakeSocket(): {
  socket: Socket;
  emit(event: SocketEvent): void;
  emitNotice(notice: SocketNotice): void;
  reset(): void;
  status(status: SocketStatus): void;
} {
  let onStatus: ((status: SocketStatus) => void) | null = null;
  let onEvent: ((event: SocketEvent) => void) | null = null;
  let onNotice: ((notice: SocketNotice) => void) | null = null;
  let onReset: (() => void) | null = null;
  const socket: Socket = {
    subscribe(fn) {
      onEvent = fn;
      return () => {
        onEvent = null;
      };
    },
    onNotice(fn) {
      onNotice = fn;
      return () => {
        onNotice = null;
      };
    },
    onCaughtUp() {
      return () => undefined;
    },
    onReset(fn) {
      onReset = fn;
      return () => {
        onReset = null;
      };
    },
    onStatus(fn) {
      onStatus = fn;
      return () => {
        onStatus = null;
      };
    },
    close() {
      onEvent = null;
      onNotice = null;
      onReset = null;
    },
  };
  return {
    socket,
    emit: (event) => onEvent?.(event),
    emitNotice: (notice) => onNotice?.(notice),
    reset: () => onReset?.(),
    status: (status) => onStatus?.(status),
  };
}

function uuidSequence(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  };
}

async function setup(initial: PageSummary[]) {
  const api = fakeApi(initial);
  const socket = fakeSocket();
  const store = createSidebarStore({
    api,
    socket: () => socket.socket,
    newId: uuidSequence(),
    debounceMs: 10,
  });
  await store.actions.setContext({ account: 0, userId: USER, workspaceId: WORKSPACE });
  return { api, socket, store };
}

const A = pageId(1);
const B = pageId(2);
const C = pageId(3);
const X = pageId(9);

describe("sidebar store", () => {
  it("reads the tree again when the socket reconnects, not on its first open", async () => {
    vi.useFakeTimers();
    const server = [summary(A, { title: "Old" })];
    const { api, socket, store } = await setup(server);
    socket.status("open");
    api.setTree([...server, summary(B, { title: "Made while down" })]);
    await vi.advanceTimersByTimeAsync(20);
    expect(store.getState().pages[B]).toBeUndefined();
    socket.status("connecting");
    socket.status("open");
    await vi.advanceTimersByTimeAsync(20);
    expect(store.getState().pages[B]?.title).toBe("Made while down");
    vi.useRealTimers();
  });

  it("optimistic create then own echo leaves one node and adopts the event version", async () => {
    vi.useFakeTimers();
    const { api, socket, store } = await setup([]);
        const deferred = api.deferredCreate();
    const created = store.actions.create({ teamId: TEAM, parentPageId: null, afterId: null, title: "Launch plan" });
    expect(Object.values(store.getState().pages)).toHaveLength(1);

    const clientMutationId = api.calls.create[0]?.clientMutationId ?? "";
    socket.emit(
      pageEvent({
        event: "page.created",
        pageId: X,
        parentType: "team",
        parentPageId: null,
        title: "Launch plan",
        position: "a0",
        version: 2,
        clientMutationId,
      }),
    );
    const pages = Object.values(store.getState().pages);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.id).toBe(X);
    expect(pages[0]?.version).toBe(2);

    deferred.resolve({ page: summary(X, { title: "Launch plan", version: 2 }) });
    await created;
    const settled = Object.values(store.getState().pages);
    expect(settled).toHaveLength(1);
    expect(settled[0]?.version).toBe(2);
    vi.useRealTimers();
  });

  it("rolls a rename back and surfaces the server error when the PATCH is rejected", async () => {
    const { api, store } = await setup([summary(A, { title: "Original" })]);
        api.failRename = new ApiError("NOT_FOUND", "Page not found", { status: 404 });

    await store.actions.rename(A, "Renamed");
    expect(store.getState().pages[A]?.title).toBe("Original");
    expect(toastStore.getState().at(-1)?.message).toBe("That page no longer exists");
    expect(store.getState().error).toBeNull();
  });

  it("reparents a page on someone else's page.moved", async () => {
    const { socket, store } = await setup([summary(A, { position: "a0" }), summary(C, { position: "a1" })]);
        socket.emit(
      pageEvent({
        event: "page.moved",
        pageId: C,
        fromTeamId: TEAM,
        parentType: "team",
        parentPageId: null,
        position: "a1",
        version: 1,
        movedIds: [C],
      }),
    );
    socket.emit(
      pageEvent({
        event: "page.moved",
        pageId: A,
        fromTeamId: TEAM,
        parentType: "page",
        parentPageId: C,
        position: "a5",
        version: 2,
        movedIds: [A],
      }),
    );
    expect(store.selectors.childrenOf(store.getState(), { parentType: "page", parentPageId: C, teamId: TEAM })).toEqual([A]);
    expect(store.selectors.childrenOf(store.getState(), { parentType: "team", parentPageId: null, teamId: TEAM })).toEqual([C]);
  });

  it("removes the whole subtree on page.left", async () => {
    const { socket, store } = await setup([
      summary(A, { position: "a0" }),
      summary(B, { parentType: "page", parentPageId: A, position: "a0" }),
    ]);
        socket.emit(pageEvent({ event: "page.left", pageId: A, pageIds: [A, B] }));
    expect(store.getState().pages[A]).toBeUndefined();
    expect(store.getState().pages[B]).toBeUndefined();
  });

  it("reloads the tree when the socket asks for a reset", async () => {
    const { api, socket, store } = await setup([summary(A, { title: "Before" })]);
        api.setTree([summary(A, { title: "After" }), summary(X, { title: "Fresh" })]);
    socket.reset();
    await vi.waitFor(() => expect(store.getState().pages[X]?.title).toBe("Fresh"));
    expect(store.getState().pages[A]?.title).toBe("After");
  });

  it("empties the tree when a reset reload finds the workspace gone", async () => {
    const { api, socket, store } = await setup([summary(A, { title: "Secret" })]);
    api.tree = async () => Promise.reject(new ApiError("NOT_FOUND", "No workspace", { status: 404 }));
    socket.reset();
    await vi.waitFor(() => expect(store.getState().pages).toEqual({}));
    expect(store.getState().teams).toEqual([]);
    expect(store.getState().children).toEqual({});
  });

  it("debounces one reload for page.moved events naming pages it has never seen", async () => {
    vi.useFakeTimers();
    const { api, socket, store } = await setup([summary(A, { title: "Visible" })]);
        expect(api.calls.tree).toBe(1);
    api.setTree([summary(A, { title: "Visible" }), summary(X, { title: "Moved in" })]);

    const unknownMove = {
      event: "page.moved",
      pageId: X,
      fromTeamId: OTHER_TEAM,
      parentType: "team",
      parentPageId: null,
      position: "a0",
      version: 1,
      movedIds: [X],
    };
    socket.emit(pageEvent(unknownMove));
    socket.emit(pageEvent({ ...unknownMove, seq: 2 }));
    await vi.advanceTimersByTimeAsync(10);
    expect(api.calls.tree).toBe(2);
    expect(store.getState().pages[X]?.title).toBe("Moved in");
    vi.useRealTimers();
  });

  it("debounces one reload for page.restored events naming pages it has never seen", async () => {
    vi.useFakeTimers();
    const { api, socket, store } = await setup([summary(A, { title: "Visible" })]);
        api.setTree([summary(A, { title: "Visible" }), summary(X, { title: "Restored" })]);

    socket.emit(
      pageEvent({
        event: "page.restored",
        pageId: X,
        pageIds: [X],
        parentType: "team",
        parentPageId: null,
        position: "a0",
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(api.calls.tree).toBe(2);
    expect(store.getState().pages[X]?.title).toBe("Restored");
    vi.useRealTimers();
  });

  it("creates a teamspace and appends it to teams", async () => {
    const newTeamId = "01950000-0000-7000-8000-000000000099" as typeof OTHER_TEAM;
    const { api, store } = await setup([summary(A)]);
    api.createTeam = vi.fn(async ({ input }) => ({
      team: {
        id: newTeamId,
        name: input.name,
        icon: input.icon ?? null,
        visibility: input.visibility,
        kind: "team" as const,
        memberCount: 1,
        myRole: "owner" as const,
        requested: false,
      },
    }));

    const created = await store.actions.createTeam({ name: "Engineering", visibility: "closed" });
    expect(created).toEqual({ id: newTeamId, name: "Engineering", visibility: "closed", kind: "team" });
    expect(store.getState().teams.some((t) => t.id === newTeamId && t.name === "Engineering")).toBe(true);
  });

  it("loads favorites, refreshes on favorites.changed notice, and supports add/remove/reorder", async () => {
    const { api, socket, store } = await setup([summary(A, { title: "Alpha" }), summary(B, { title: "Beta" })]);
    let serverFavs = [
      {
        pageId: A,
        title: "Alpha",
        icon: null,
        teamId: TEAM,
        parentType: "team" as const,
        collectionId: null,
        position: "a0",
        createdAt: AT,
      },
    ];
    api.favorites = vi.fn(async () => ({ items: serverFavs }));
    api.addFavorite = vi.fn(async ({ pageId }) => ({
      item: {
        pageId,
        title: "Beta",
        icon: null,
        teamId: TEAM,
        parentType: "team" as const,
        collectionId: null,
        position: "a1",
        createdAt: AT,
      },
    }));
    api.removeFavorite = vi.fn(async ({ pageId }) => ({ pageId }));
    api.reorderFavorite = vi.fn(async ({ pageId }) => ({
      item: {
        pageId,
        title: "Beta",
        icon: null,
        teamId: TEAM,
        parentType: "team" as const,
        collectionId: null,
        position: "a0",
        createdAt: AT,
      },
    }));

    await store.actions.load();
    expect(store.getState().favorites.map((f) => f.pageId)).toEqual([A]);
    expect(store.selectors.isFavorite(store.getState(), A)).toBe(true);

    await store.actions.addFavorite(B);
    expect(store.getState().favorites.map((f) => f.pageId)).toEqual([A, B]);

    await store.actions.reorderFavorite(B, null);
    expect(store.getState().favorites.map((f) => f.pageId)).toEqual([B, A]);

    await store.actions.removeFavorite(A);
    expect(store.getState().favorites.map((f) => f.pageId)).toEqual([B]);

    serverFavs = [];
    socket.emitNotice({ type: "notice", notice: "favorites.changed", workspaceId: WORKSPACE });
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getState().favorites).toEqual([]);
  });

  it("duplicates a page and sets trash toast with restore", async () => {
    const COPY = pageId(50);
    const { api, store } = await setup([summary(A, { title: "Roadmap" })]);
    api.duplicate = vi.fn(async () => ({
      page: summary(COPY, { title: "Roadmap (copy)", position: "a1" }),
      copiedIds: [COPY],
    }));
    api.restore = vi.fn(async () => ({
      page: summary(A, { title: "Roadmap" }),
      restoredIds: [A],
      restoredTo: "original" as const,
    }));

    const copiedId = await store.actions.duplicate(A);
    expect(copiedId).toBe(COPY);

    await store.actions.trash(A);
    expect(store.getState().pages[A]).toBeUndefined();
    expect(store.getState().lastTrashed).toBe(A);
    expect(toastStore.getState().at(-1)?.message).toBe('Moved “Roadmap” to Trash');

    await store.actions.restore(A);
    expect(api.restore).toHaveBeenCalledTimes(1);
    expect(store.getState().lastTrashed).toBeNull();
  });

  it("shows the Duplicating toast only while the request is still pending", async () => {
    const { api, store } = await setup([summary(A, { title: "Roadmap" })]);
    toastStore.clear();
    vi.useFakeTimers();
    let finish: () => void = () => {};
    api.duplicate = vi.fn(
      () =>
        new Promise<{ page: PageSummary; copiedIds: PageId[] }>((resolve) => {
          finish = () => resolve({ page: summary(pageId(51)), copiedIds: [pageId(51)] });
        }),
    );
    const done = store.actions.duplicate(A);
    expect(toastStore.getState()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(toastStore.getState().map((toast) => toast.message)).toEqual(["Duplicating…"]);
    finish();
    await done;
    expect(toastStore.getState()).toEqual([]);
    vi.useRealTimers();
  });

  it("falls back to the cached database pages and views when the collections request fails", async () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    });
    const ctx = { account: 0, userId: USER, workspaceId: WORKSPACE };
    const views = [
      { id: ViewId.parse("00000000-0000-4000-8000-000000000011"), name: "Board", type: "board" as const, position: "a0" },
    ];
    writeCollections(ctx, { databaseIds: { [A]: true }, viewsByPage: { [A]: views } });
    const api = fakeApi([summary(A, { title: "Tasks" })]);
    api.collections = vi.fn(async () => {
      throw new ApiError("NETWORK", "offline", { status: 0 });
    });
    const store = createSidebarStore({ api, socket: () => null, newId: uuidSequence() });

    await store.actions.setContext(ctx);
    expect(store.getState().databaseIds[A]).toBe(true);
    expect(store.getState().viewsByPage[A]).toEqual(views);
    vi.unstubAllGlobals();
  });

  it("never sends the still-pending temp id of a create as the next create's afterId", async () => {
    const { api, store } = await setup([summary(A, { position: "a0" })]);
    const deferred = api.deferredCreate();
    const input = { teamId: TEAM, parentPageId: null, title: "New" };

    const first = store.actions.create({ ...input, afterId: A });
    const tempId = Object.values(store.getState().pages).find((page) => page.id !== A)?.id;
    expect(tempId).toBeDefined();
    const second = store.actions.create({ ...input, afterId: tempId ?? null });

    expect(api.calls.create.map((call) => call.input.afterId)).toEqual([A, A]);
    deferred.resolve({ page: summary(X, { position: "a1" }) });
    await Promise.all([first, second]);
  });

  it("offers Undo for a move to another parent but not for a reorder", async () => {
    const { store } = await setup([summary(A, { position: "a0" }), summary(B, { position: "a1" })]);
    toastStore.clear();

    await store.actions.move(B, { teamId: TEAM, parentPageId: null, afterId: null });
    expect(store.getState().lastMove).toBeNull();
    expect(toastStore.getState()).toHaveLength(0);

    await store.actions.move(B, { teamId: TEAM, parentPageId: A, afterId: null });
    expect(store.getState().lastMove?.pageId).toBe(B);
    expect(toastStore.getState()).toHaveLength(1);
  });
});
