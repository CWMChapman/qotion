import type { PageCover, PageDetail, PageId, PageResponse, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import type { SocketEvent } from "../../common/realtime/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import type { PageApi, PageContext } from "./api.ts";
import { createPageStore } from "./store.ts";
import type { SyncSources } from "./sync.ts";

const PAGE_ID = "01950000-0000-7000-8000-000000000101" as PageId;
const CTX: PageContext = {
  account: 0,
  userId: "01950000-0000-7000-8000-000000000001" as UserId,
  workspaceId: "01950000-0000-7000-8000-000000000010" as WorkspaceId,
};
const GALLERY: PageCover = { v: 1, kind: "gallery", id: "gradient-1" };

const detail = {
  page: { id: PAGE_ID, title: "Doc", icon: null, version: 1, fullWidth: false, smallText: false, cover: null },
  breadcrumbs: [],
  canEdit: true,
} as unknown as PageDetail;

const response = (patch: object, version = 2) => ({ page: { ...detail.page, ...patch, version } }) as PageResponse;

async function openStore(patchSettings: NonNullable<PageApi["patchSettings"]>, isTitleFocused = () => false) {
  let emit: (event: SocketEvent) => void = () => {};
  const sources: SyncSources = {
    tree: { getState: () => ({ pages: {}, lastTrashed: null }), subscribe: () => () => {} },
    socket: () => ({
      subscribe: (listener) => {
        emit = listener;
        return () => {};
      },
      onReset: () => () => {},
    }),
    isTitleFocused,
  };
  const api = { get: vi.fn(async () => detail), patchSettings } as unknown as PageApi;
  let ids = 0;
  const store = createPageStore({ api, sources, newId: () => `m${++ids}` });
  await store.actions.load(PAGE_ID, CTX);
  const page = () => store.getState().detail?.page;
  return { store, page, emit: (e: object) => emit(e as SocketEvent) };
}

describe("page settings in the store", () => {
  it("shows a write at once and keeps it over the echo of an earlier one", async () => {
    const answers: Array<(r: PageResponse) => void> = [];
    const send = vi.fn(() => new Promise<PageResponse>((resolve) => answers.push(resolve)));
    const { store, page, emit } = await openStore(send);

    const on = store.actions.setPageFormat(PAGE_ID, { fullWidth: true });
    const off = store.actions.setPageFormat(PAGE_ID, { fullWidth: false });
    expect(page()?.fullWidth).toBe(false);
    emit({ event: "page.updated", pageId: PAGE_ID, version: 2, changed: { fullWidth: true } });
    expect(page()).toMatchObject({ fullWidth: false, version: 2 });

    await vi.waitFor(() => expect(answers).toHaveLength(1));
    answers[0]?.(response({ fullWidth: true }));
    await on;
    expect(page()?.fullWidth).toBe(false);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]?.(response({ fullWidth: false }, 3));
    await off;
    expect(page()).toMatchObject({ fullWidth: false, version: 3 });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ patch: { fullWidth: true }, clientMutationId: "m1" }));
  });

  it("rolls a refused quiet write back without a toast", async () => {
    const show = vi.spyOn(toastStore, "show");
    const { store, page } = await openStore(vi.fn().mockRejectedValue(new Error("nope")));
    await store.actions.setPageFormat(PAGE_ID, { fullWidth: true }, { quiet: true });
    expect(page()?.fullWidth).toBe(false);
    expect(show).not.toHaveBeenCalled();
    show.mockRestore();
  });

  it("applies another user's change from page.updated", async () => {
    const { page, emit } = await openStore(vi.fn());
    emit({ event: "page.updated", pageId: PAGE_ID, version: 2, changed: { smallText: true, cover: GALLERY } });
    expect(page()).toMatchObject({ smallText: true, cover: GALLERY, fullWidth: false, version: 2 });
  });

  it("applies another user's settings at once while a focused title holds back their rename", async () => {
    const { page, emit } = await openStore(vi.fn(), () => true);
    emit({ event: "page.updated", pageId: PAGE_ID, version: 2, changed: { title: "Renamed", smallText: true, cover: GALLERY } });
    expect(page()).toMatchObject({ title: "Doc", smallText: true, cover: GALLERY, version: 1 });
  });

  it("rolls back a refused write with a toast", async () => {
    const show = vi.spyOn(toastStore, "show");
    const { store, page } = await openStore(vi.fn(async () => Promise.reject(new Error("no"))));
    const done = store.actions.setPageCover(PAGE_ID, GALLERY);
    expect(page()?.cover).toEqual(GALLERY);
    await done;
    expect(page()?.cover).toBeNull();
    expect(show).toHaveBeenCalledWith({ message: "Couldn't update the page" });
    show.mockRestore();
  });

  it("reset drops the page, and a late answer does not bring it back", async () => {
    let answer: (r: PageResponse) => void = () => {};
    const { store } = await openStore(vi.fn(() => new Promise<PageResponse>((resolve) => (answer = resolve))));
    const done = store.actions.setPageCover(PAGE_ID, GALLERY);
    await Promise.resolve();
    store.actions.reset();
    answer(response({ cover: GALLERY }));
    await done;
    expect(store.getState().detail).toBeNull();
  });
});
