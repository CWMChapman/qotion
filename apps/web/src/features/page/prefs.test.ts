// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserId } from "@tn/core/contracts";
import { setPagePref, usePagePrefs } from "./prefs.ts";

interface Page {
  id: string;
  fullWidth?: boolean;
  smallText?: boolean;
}
const store = vi.hoisted(() => ({
  state: { loading: false, detail: null as { canEdit: boolean; page: Page } | null },
  setPageFormat: vi.fn<(pageId: string, patch: Partial<Page>) => Promise<void>>(),
}));

vi.mock("./useStore.ts", () => ({ usePage: (select: (state: typeof store.state) => unknown) => select(store.state) }));
vi.mock("./store.ts", () => ({
  pageStore: { getState: () => store.state },
  pageActions: { setPageFormat: store.setPageFormat },
}));

const USER = UserId.parse("00000000-0000-7000-8000-000000000001");
const KEY = `tn:v2:page-prefs:${USER}`;
const OFF = { fullWidth: false, smallText: false };

function open(page: Page, canEdit = true): void {
  store.state = { loading: false, detail: { canEdit, page } };
}

function keepLocally(pages: Record<string, { fullWidth: boolean; smallText: boolean }>): void {
  window.localStorage.setItem(KEY, JSON.stringify({ v: 2, pages }));
}

const render = () => act(async () => void renderHook(() => usePagePrefs(USER)));

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/u/0/w/acme/p/a");
  store.state = { loading: false, detail: null };
  // The real action applies the patch to the open page.
  store.setPageFormat.mockReset().mockImplementation(async (_id, patch) => {
    Object.assign(store.state.detail?.page ?? {}, patch);
  });
});
afterEach(cleanup);

describe("page prefs", () => {
  it("reads the settings of the page asked for, and nothing for another one", () => {
    open({ id: "a", fullWidth: true, smallText: true });
    expect(renderHook(() => usePagePrefs(USER)).result.current).toEqual({ fullWidth: true, smallText: true });
    expect(renderHook(() => usePagePrefs(USER, "b")).result.current).toEqual(OFF);
  });

  it("writes through the page store, and never for a view-only page", () => {
    open({ id: "a" }, false);
    setPagePref(USER, { fullWidth: true });
    expect(store.setPageFormat).not.toHaveBeenCalled();
    open({ id: "a" });
    setPagePref(USER, { fullWidth: true });
    expect(store.setPageFormat).toHaveBeenCalledWith("a", { fullWidth: true });
  });
});

describe("local settings moving to the server", () => {
  it("sends the true values the server lacks once, then removes the key", async () => {
    keepLocally({ a: { fullWidth: true, smallText: true } });
    open({ id: "a", fullWidth: false, smallText: true });
    await render();
    await render();
    expect(store.setPageFormat.mock.calls).toEqual([["a", { fullWidth: true }, { quiet: true }]]);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps the other pages' values", async () => {
    keepLocally({ a: { fullWidth: false, smallText: true }, b: { fullWidth: true, smallText: false } });
    open({ id: "a" });
    await render();
    expect(store.setPageFormat.mock.calls).toEqual([["a", { smallText: true }, { quiet: true }]]);
    expect(window.localStorage.getItem(KEY)).toContain('"b"');
  });

  it("sends nothing for a view-only page", async () => {
    keepLocally({ a: { fullWidth: true, smallText: false } });
    open({ id: "a" }, false);
    await render();
    expect(store.setPageFormat).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).not.toBeNull();
  });

  it("keeps the value when the write was refused", async () => {
    keepLocally({ a: { fullWidth: true, smallText: false } });
    open({ id: "a" });
    store.setPageFormat.mockResolvedValue(undefined);
    await render();
    expect(window.localStorage.getItem(KEY)).not.toBeNull();
  });
});
