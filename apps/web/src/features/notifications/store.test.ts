import { OFFLINE_NOT_CACHED, OfflineError } from "../../common/offline/errors.ts";
import {
  NotificationId as NotificationIdSchema,
  type NotificationItem,
  NotificationList,
  PageId as PageIdSchema,
  ThreadId as ThreadIdSchema,
  UserId as UserIdSchema,
  WorkspaceId as WorkspaceIdSchema,
} from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import type { NotificationsApi } from "./api.ts";
import { createNotificationsStore, type NotificationsContext } from "./store.ts";

const USER = UserIdSchema.parse("01950000-0000-7000-8000-000000000001");
const WORKSPACE = WorkspaceIdSchema.parse("01950000-0000-7000-8000-000000000010");
const PAGE = PageIdSchema.parse("01950000-0000-7000-8000-000000000030");
const THREAD = ThreadIdSchema.parse("01950000-0000-7000-8000-000000000a01");
const N1 = NotificationIdSchema.parse("01950000-0000-7000-8000-000000000c01");
const N2 = NotificationIdSchema.parse("01950000-0000-7000-8000-000000000c02");
const AT = "2026-12-09T11:00:00.000Z";
const CTX: NotificationsContext = { account: 0, userId: USER, workspaceId: WORKSPACE };

function makeItem(id: typeof N1, readAt: string | null = null): NotificationItem {
  return {
    id,
    type: "mention",
    createdAt: AT,
    readAt,
    workspaceSlug: "acme",
    actor: { kind: "user", id: USER, name: "Ada", clientName: null },
    page: { id: PAGE, title: "Roadmap" },
    blockId: "block-1",
    threadId: THREAD,
    commentId: null,
    excerpt: "Please review",
    statusChange: null,
  };
}

function fakeApi(overrides: Partial<NotificationsApi> = {}): NotificationsApi {
  return {
    list: vi.fn(async () => NotificationList.parse({ items: [makeItem(N1)], nextCursor: null, unreadCount: 1 })),
    get: vi.fn(async (_ctx, id) => makeItem(id)),
    markRead: vi.fn(async () => ({ unreadCount: 0 })),
    archive: vi.fn(async () => ({ unreadCount: 0 })),
    getWatch: vi.fn<NotificationsApi["getWatch"]>(async () => ({ state: "default", watching: true })),
    putWatch: vi.fn<NotificationsApi["putWatch"]>(async (_ctx, _pageId, state) => ({
      state,
      watching: state !== "mute",
    })),
    getPrefs: vi.fn<NotificationsApi["getPrefs"]>(async () => ({
      prefs: { v: 1, muted: false, push: "all", email: "mentions", digest: false, zone: "UTC" },
      version: 1,
    })),
    putPrefs: vi.fn(async (_ctx, prefs) => ({ prefs, version: 2 })),
    getPushConfig: vi.fn(async () => ({ enabled: false, vapidPublicKey: null })),
    getPushStatus: vi.fn(async () => ({ subscribed: false })),
    subscribePush: vi.fn(async () => ({
      id: "01950000-0000-7000-8000-000000000d01" as never,
    })),
    unsubscribePush: vi.fn(async () => ({ remaining: 0 })),
    ...overrides,
  };
}

describe("notifications store", () => {
  it("notice increments unreadCount and prepends the fetched item", async () => {
    const api = fakeApi({
      get: vi.fn(async () => makeItem(N2)),
    });
    const store = createNotificationsStore({ api, newId: () => "cmid-1", now: () => new Date(AT) });
    await store.actions.load(CTX);
    expect(store.getState().unreadCount).toBe(1);
    expect(store.getState().items.map((i) => i.id)).toEqual([N1]);

    await store.actions.handleNotice({
      type: "notice",
      notice: "notification.created",
      workspaceId: WORKSPACE,
      notificationId: N2,
    });

    expect(store.getState().unreadCount).toBe(2);
    expect(store.getState().items.map((i) => i.id)).toEqual([N2, N1]);
  });

  it("markRead rolls back items and unreadCount on HTTP error", async () => {
    const api = fakeApi({
      markRead: vi.fn(async () => {
        throw new ApiError("INTERNAL", "Server unavailable", { status: 500 });
      }),
    });
    const store = createNotificationsStore({ api, newId: () => "cmid-1", now: () => new Date(AT) });
    await store.actions.load(CTX);

    await store.actions.markRead(N1);

    expect(store.getState().unreadCount).toBe(1);
    expect(store.getState().items[0]?.readAt).toBeNull();
    expect(store.getState().error).toBe("Server unavailable");
  });

  it("drops a list requested before Mark all read, so rows do not come back unread", async () => {
    const stale = { items: [makeItem(N1)], nextCursor: null, unreadCount: 1 };
    let release: (value: typeof stale) => void = () => undefined;
    const list = vi
      .fn<NotificationsApi["list"]>()
      .mockResolvedValueOnce(stale)
      .mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
      .mockResolvedValue({ items: [], nextCursor: null, unreadCount: 0 });
    const store = createNotificationsStore({ api: fakeApi({ list }), newId: () => "cmid-1" });
    await store.actions.load(CTX);

    const filtering = store.actions.setUnreadOnly(true);
    await store.actions.markAllRead();
    release(stale);
    await filtering;

    expect(store.getState().items).toEqual([]);
    expect(store.getState().unreadCount).toBe(0);
    expect(store.getState().loading).toBe(false);
  });

  it("reset refetches unread count", async () => {
    const list = vi
      .fn<NotificationsApi["list"]>()
      .mockResolvedValueOnce({ items: [makeItem(N1)], nextCursor: null, unreadCount: 1 })
      .mockResolvedValueOnce({ items: [], nextCursor: null, unreadCount: 4 });
    const store = createNotificationsStore({ api: fakeApi({ list }) });
    await store.actions.load(CTX);
    expect(store.getState().unreadCount).toBe(1);

    await store.actions.handleReset();

    expect(list).toHaveBeenCalledTimes(2);
    expect(store.getState().unreadCount).toBe(4);
  });

  it("caught-up and panel open reload the list, so missed notices show", async () => {
    const list = vi
      .fn<NotificationsApi["list"]>()
      .mockResolvedValueOnce({ items: [makeItem(N1)], nextCursor: null, unreadCount: 1 })
      .mockResolvedValue({ items: [makeItem(N2), makeItem(N1)], nextCursor: null, unreadCount: 2 });
    const store = createNotificationsStore({ api: fakeApi({ list }) });
    await store.actions.load(CTX);
    await store.actions.handleCaughtUp();
    expect(store.getState().items.map((i) => i.id)).toEqual([N2, N1]);
    await store.actions.reload();
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("a created notice whose item cannot be read takes the server's count back", async () => {
    const get = vi.fn(async () => {
      throw new ApiError("NOT_FOUND", "Not found", { status: 404 });
    });
    const store = createNotificationsStore({ api: fakeApi({ get }) });
    await store.actions.load(CTX);
    await store.actions.handleNotice({ type: "notice", notice: "notification.created", workspaceId: WORKSPACE, notificationId: N2 });
    expect(store.getState().unreadCount).toBe(1);
  });

  it("a removed notice drops the rows and takes the count", async () => {
    const store = createNotificationsStore({ api: fakeApi() });
    await store.actions.load(CTX);
    await store.actions.handleNotice({ type: "notice", notice: "notification.removed", workspaceId: WORKSPACE, ids: [N1], unreadCount: 0 });
    expect(store.getState().items).toEqual([]);
    expect(store.getState().unreadCount).toBe(0);
  });

  it("a removed notice with no ids (page restored) fetches the list again", async () => {
    const list = vi
      .fn<NotificationsApi["list"]>()
      .mockResolvedValueOnce({ items: [], nextCursor: null, unreadCount: 0 })
      .mockResolvedValue({ items: [makeItem(N1)], nextCursor: null, unreadCount: 1 });
    const store = createNotificationsStore({ api: fakeApi({ list }) });
    await store.actions.load(CTX);
    await store.actions.handleNotice({ type: "notice", notice: "notification.removed", workspaceId: WORKSPACE, ids: [], unreadCount: 1 });
    expect(store.getState().items.map((i) => i.id)).toEqual([N1]);
    expect(store.getState().unreadCount).toBe(1);
  });

  it("archive removes the matching rows at once and puts them back on failure", async () => {
    const list = vi.fn<NotificationsApi["list"]>(async () => ({
      items: [makeItem(N1), makeItem(N2, AT)],
      nextCursor: null,
      unreadCount: 1,
    }));
    const archive = vi
      .fn<NotificationsApi["archive"]>()
      .mockResolvedValueOnce({ unreadCount: 1 })
      .mockRejectedValueOnce(new ApiError("INTERNAL", "Server unavailable", { status: 500 }));
    const store = createNotificationsStore({ api: fakeApi({ list, archive }), newId: () => "cmid-1" });
    await store.actions.load(CTX);

    await store.actions.archive({ read: true });
    expect(store.getState().items.map((i) => i.id)).toEqual([N1]);

    await store.actions.archive({ ids: [N1] });
    expect(store.getState().items.map((i) => i.id)).toEqual([N1]);
    expect(store.getState().unreadCount).toBe(1);
    expect(store.getState().error).toBe("Server unavailable");
  });

  it("the Archived filter asks for the archive and never shows inbox rows under it", async () => {
    const list = vi
      .fn<NotificationsApi["list"]>()
      .mockResolvedValueOnce({ items: [makeItem(N1)], nextCursor: null, unreadCount: 1 })
      .mockResolvedValue({ items: [makeItem(N2, AT)], nextCursor: null, unreadCount: 1 });
    const store = createNotificationsStore({ api: fakeApi({ list }) });
    await store.actions.load(CTX);
    const switching = store.actions.setArchived(true);
    expect(store.getState().items).toEqual([]);
    await switching;
    expect(list).toHaveBeenLastCalledWith(CTX, { unreadOnly: false, archived: true });
    expect(store.getState().items.map((i) => i.id)).toEqual([N2]);
  });

  it("treats a 404 watch lookup as not watching, with no error", async () => {
    const getWatch = vi.fn(async () => {
      throw new ApiError("NOT_FOUND", "Not found", { status: 404 });
    });
    const store = createNotificationsStore({ api: fakeApi({ getWatch }) });
    await store.actions.loadWatch({ account: 0, userId: CTX.userId }, PAGE);
    expect(store.getState().watches[PAGE]).toEqual({ state: "default", saving: false, error: null });
  });

  it("loads and updates page watch state, rolling back and surfacing errors on failure", async () => {
    const api = fakeApi({
      getWatch: vi.fn(async () => ({ state: "watch" as const, watching: true })),
      putWatch: vi.fn(async () => {
        throw new ApiError("FORBIDDEN", "Cannot watch", { status: 403 });
      }),
    });
    const store = createNotificationsStore({ api });
    await store.actions.loadWatch({ account: 0, userId: CTX.userId }, PAGE);
    expect(store.getState().watches[PAGE]).toEqual({ state: "watch", saving: false, error: null });

    const ok = await store.actions.setWatch({ account: 0, userId: CTX.userId }, PAGE, "mute");
    expect(ok).toBe(false);
    expect(store.getState().watches[PAGE]).toEqual({
      state: "watch",
      saving: false,
      error: "Cannot watch",
    });
  });

  it("never shows an offline code: quiet on load, a sentence on a watch change or inbox load", async () => {
    const offline = async (): Promise<never> => {
      throw new OfflineError(OFFLINE_NOT_CACHED);
    };
    const store = createNotificationsStore({ api: fakeApi({ getWatch: offline, putWatch: offline, list: offline }) });
    const ctx = { account: 0, userId: CTX.userId };
    await store.actions.loadWatch(ctx, PAGE);
    expect(store.getState().watches[PAGE]?.error).toBeNull();
    await store.actions.setWatch(ctx, PAGE, "mute");
    expect(store.getState().watches[PAGE]?.error).toBe("You're offline — this needs a connection");
    await store.actions.load(CTX);
    expect(store.getState().error).toBe("You're offline — this needs a connection");
  });

  it("resets unreadCount immediately when switching workspaces", async () => {
    const other = WorkspaceIdSchema.parse("01950000-0000-7000-8000-000000000099");
    let resolveNext!: (value: { items: []; nextCursor: null; unreadCount: number }) => void;
    const list = vi
      .fn<NotificationsApi["list"]>()
      .mockResolvedValueOnce({ items: [makeItem(N1)], nextCursor: null, unreadCount: 3 })
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveNext = resolve;
      }));
    const store = createNotificationsStore({ api: fakeApi({ list }) });
    await store.actions.load(CTX);
    expect(store.getState().unreadCount).toBe(3);

    const switching = store.actions.load({ ...CTX, workspaceId: other });
    expect(store.getState().workspaceId).toBe(other);
    expect(store.getState().unreadCount).toBe(0);
    resolveNext({ items: [], nextCursor: null, unreadCount: 1 });
    await switching;
    expect(store.getState().unreadCount).toBe(1);
  });
});
