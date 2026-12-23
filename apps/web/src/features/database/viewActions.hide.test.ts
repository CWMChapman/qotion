// @vitest-environment jsdom
import { ViewId } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseApi } from "./api.ts";
import { COLLECTION, USER, VIEW, WS, bundle, fakeApi } from "./components/values/test-api.ts";
import { createDatabaseStore } from "./store.ts";

async function loaded() {
  const putView = vi.fn<DatabaseApi["putView"]>(() => new Promise(() => undefined));
  const keepalive = vi.fn<NonNullable<DatabaseApi["putViewKeepalive"]>>(() => new Promise(() => undefined));
  const store = createDatabaseStore({ api: { ...fakeApi, putView, putViewKeepalive: keepalive }, accountIndex: () => 0, newId: () => "id-1" });
  store.actions.bind({ userId: USER, workspaceId: WS });
  await store.actions.loadCollection(COLLECTION);
  expect(store.getState().views[ViewId.parse(VIEW)]).toBeDefined();
  const rename = (name: string): void => store.actions.updateView(VIEW, (v) => ({ ...v, name }));
  return { store, putView, keepalive, rename, config: () => bundle().views[0]?.config };
}

function hideTab(): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  Reflect.deleteProperty(document, "visibilityState");
}

describe("view changes when the page is hidden or unloaded", () => {
  const stores: Array<{ actions: { bind(s: null): void } }> = [];
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    // Listeners outlive a test; an unbound store has no queue left to send.
    for (const s of stores.splice(0)) s.actions.bind(null);
    vi.useRealTimers();
  });

  it.each([
    ["pagehide", () => void window.dispatchEvent(new Event("pagehide"))],
    ["a hidden tab", hideTab],
  ])("sends a debounced change at once, with keepalive, on %s", async (_name, hide) => {
    const { store, putView, keepalive, rename } = await loaded();
    stores.push(store);
    rename("Renamed");
    hide();
    expect(keepalive).toHaveBeenCalledTimes(1);
    expect(keepalive.mock.calls[0]?.[2]).toMatchObject({ ifMatch: 1, config: { name: "Renamed" } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(putView).not.toHaveBeenCalled();
    expect(keepalive).toHaveBeenCalledTimes(1);
  });

  it("on unload re-sends the latest change over a request still in flight, without the version check", async () => {
    const { store, putView, keepalive, rename } = await loaded();
    stores.push(store);
    rename("One");
    await vi.advanceTimersByTimeAsync(300);
    rename("Two");
    expect(putView).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pagehide"));
    expect(keepalive).toHaveBeenCalledTimes(1);
    expect(keepalive.mock.calls[0]?.[2]?.config).toMatchObject({ name: "Two" });
    expect(keepalive.mock.calls[0]?.[2]).not.toHaveProperty("ifMatch");
  });

  it("sends nothing when no change is waiting", async () => {
    const { store, keepalive } = await loaded();
    stores.push(store);
    window.dispatchEvent(new Event("pagehide"));
    expect(keepalive).not.toHaveBeenCalled();
  });
});
