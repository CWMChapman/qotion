import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import * as Y from "yjs";
import { closeUserResources } from "../../../common/offline/db.ts";
import { attachOfflinePersistence } from "../offline/persistence.ts";
import { resetConnectivity } from "../../../common/offline/connectivity.ts";

const providers: Array<{
  emitSynced: () => void;
  emitStep2Message: () => void;
  emitClose: () => void;
  emitStatus: (status: string) => void;
  emitServerState: () => void;
  destroyed: boolean;
}> = [];

vi.mock("@hocuspocus/provider", () => {
  class FakeHocuspocusProvider {
    synced = false;
    unsyncedChanges = 0;
    destroyed = false;
    private listeners = new Map<string, Set<(...args: unknown[]) => void>>();

    constructor() {
      providers.push(this);
    }

    on(event: string, fn: (...args: unknown[]) => void): void {
      const set = this.listeners.get(event) ?? new Set();
      set.add(fn);
      this.listeners.set(event, set);
    }

    off(event: string, fn: (...args: unknown[]) => void): void {
      this.listeners.get(event)?.delete(fn);
    }

    emitSynced(): void {
      this.synced = true;
      for (const fn of [...(this.listeners.get("synced") ?? [])]) fn({ state: true });
    }

    /** The `message` hook for a sync step 2, without a `synced` event. */
    emitStep2Message(): void {
      const parts: unknown[] = ["doc", 0, 1];
      const message = { readVarString: () => parts.shift(), readVarUint: () => parts.shift() };
      for (const fn of [...(this.listeners.get("message") ?? [])]) fn({ message });
    }

    emitStatus(status: string): void {
      for (const fn of [...(this.listeners.get("status") ?? [])]) fn({ status });
    }

    emitClose(): void {
      this.synced = false;
      for (const fn of [...(this.listeners.get("close") ?? [])]) fn({});
    }

    /** Sync step 2 as the provider sees it: the `message` hook first, then `synced` after applying. */
    emitServerState(): void {
      this.emitStep2Message();
      this.emitSynced();
    }

    destroy(): void {
      this.destroyed = true;
    }
  }
  return { HocuspocusProvider: FakeHocuspocusProvider };
});

import { createSessionStore, LOCAL_STATE_WAIT_MS } from "./session.ts";

const userId = UserId.parse("01950000-0000-7000-8000-0000000000c1");
const workspaceId = WorkspaceId.parse("01950000-0000-7000-8000-000000000003");

afterEach(async () => {
  providers.length = 0;
  resetConnectivity();
  vi.useRealTimers();
  await closeUserResources(userId);
});

async function seedLocalState(pageId: string): Promise<void> {
  const seed = new Y.Doc();
  const persistence = attachOfflinePersistence(seed, { userId, workspaceId, pageId });
  await persistence.whenLoaded;
  seed.getText("body").insert(0, "cached");
  await persistence.destroy();
  seed.destroy();
}

describe("createSessionStore with offline persistence", () => {
  it("sets needsConnection when offline with no local state", async () => {
    const store = createSessionStore({
      pageId: "01950000-0000-7000-8000-0000000000d1",
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => false,
    });
    const unsubscribe = store.subscribe(() => {});
    await vi.waitFor(() => {
      expect(store.get()?.needsConnection).toBe(true);
    });
    expect(store.get()?.ready).toBe(false);
    unsubscribe();
    expect(providers[0]?.destroyed).toBe(true);
  });

  it("sets ready when offline with locally persisted state", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000d2";
    const seed = new Y.Doc();
    const persistence = attachOfflinePersistence(seed, { userId, workspaceId, pageId });
    await persistence.whenLoaded;
    seed.getText("body").insert(0, "cached");
    await persistence.destroy();
    seed.destroy();

    const store = createSessionStore({
      pageId,
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => false,
    });
    const unsubscribe = store.subscribe(() => {});
    await vi.waitFor(() => {
      expect(store.get()?.ready).toBe(true);
    });
    expect(store.get()?.needsConnection).toBe(false);
    unsubscribe();
  });

  it("shows local state while online when the server is refused, and keeps it once it is back", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000d7";
    const seed = new Y.Doc();
    const persistence = attachOfflinePersistence(seed, { userId, workspaceId, pageId });
    await persistence.whenLoaded;
    seed.getText("body").insert(0, "cached");
    await persistence.destroy();
    seed.destroy();

    const store = createSessionStore({
      pageId,
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => true,
    });
    const unsubscribe = store.subscribe(() => {});
    for (let i = 0; i < 3; i += 1) providers[0]?.emitStatus("disconnected");
    await vi.waitFor(() => {
      expect(store.get()?.ready).toBe(true);
    });
    providers[0]?.emitStatus("connected");
    expect(store.get()?.ready).toBe(true);
    unsubscribe();
  });

  it("sets ready when online and the server state arrives", async () => {
    const store = createSessionStore({
      pageId: "01950000-0000-7000-8000-0000000000d3",
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => true,
    });
    const unsubscribe = store.subscribe(() => {});
    expect(store.get()?.ready).toBe(false);
    providers[0]?.emitServerState();
    expect(store.get()?.ready).toBe(true);
    expect(store.get()?.needsConnection).toBe(false);
    unsubscribe();
  });

  it("stays not ready on a synced event that only acknowledges local writes", () => {
    const store = createSessionStore({
      pageId: "01950000-0000-7000-8000-0000000000d4",
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => true,
    });
    const unsubscribe = store.subscribe(() => {});
    providers[0]?.emitSynced();
    expect(store.get()?.ready).toBe(false);
    unsubscribe();
  });

  it("sets ready when the server state arrives after an ack already reported synced", async () => {
    const store = createSessionStore({
      pageId: "01950000-0000-7000-8000-0000000000d5",
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => true,
    });
    const unsubscribe = store.subscribe(() => {});
    providers[0]?.emitSynced();
    expect(store.get()?.ready).toBe(false);
    // The provider does not emit `synced` again once an ack has set it.
    providers[0]?.emitStep2Message();
    await Promise.resolve();
    expect(store.get()?.ready).toBe(true);
    unsubscribe();
  });

  it("forgets a sync step 2 from a connection that closed", async () => {
    const store = createSessionStore({
      pageId: "01950000-0000-7000-8000-0000000000d6",
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => true,
    });
    const unsubscribe = store.subscribe(() => {});
    providers[0]?.emitStep2Message();
    await Promise.resolve();
    providers[0]?.emitClose();
    providers[0]?.emitSynced();
    expect(store.get()?.ready).toBe(false);
    unsubscribe();
  });

  it("sets needsConnection when online with no local state and the sockets keep failing", async () => {
    const store = createSessionStore({
      pageId: "01950000-0000-7000-8000-0000000000d8",
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => true,
    });
    const unsubscribe = store.subscribe(() => {});
    expect(store.get()?.needsConnection).toBe(false);
    for (let i = 0; i < 3; i += 1) providers[0]?.emitStatus("disconnected");
    await vi.waitFor(() => {
      expect(store.get()?.needsConnection).toBe(true);
    });
    expect(store.get()?.ready).toBe(false);
    unsubscribe();
  });

  it("shows local state after the wait when the server is reachable but never syncs", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000d9";
    await seedLocalState(pageId);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const store = createSessionStore({
      pageId,
      workspaceId,
      account: 0,
      userId,
      onStateless: () => {},
      origin: "http://localhost:4442",
      isOnline: () => true,
    });
    const onChange = vi.fn();
    const unsubscribe = store.subscribe(onChange);
    // The second publish is the local load, which arms the wait. `vi.waitFor` would advance the fake clock.
    while (onChange.mock.calls.length < 2) await new Promise((resolve) => setImmediate(resolve));
    vi.advanceTimersByTime(LOCAL_STATE_WAIT_MS - 1);
    expect(store.get()?.ready).toBe(false);
    vi.advanceTimersByTime(1);
    expect(store.get()?.ready).toBe(true);
    unsubscribe();
  });
});
