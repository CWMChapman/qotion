import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import * as Y from "yjs";
import { DocRow, activateUser, closeUserResources, openUserDb } from "../../../common/offline/db.ts";
import { getPending } from "../../../common/offline/pending.ts";
import { wipeUser } from "../../../common/offline/wipe.ts";
import { attachOfflinePersistence } from "./persistence.ts";
import { syncPendingDocs, type SyncPendingProvider } from "./pending-sync.ts";

const userId = UserId.parse("01950000-0000-7000-8000-0000000000b1");
const workspaceId = WorkspaceId.parse("01950000-0000-7000-8000-000000000002");
const fixedNow = (): string => "2026-12-09T11:00:00.000Z";

type ProviderEvent = "synced" | "unsyncedChanges" | "authenticationFailed" | "close";

class FakeProvider implements SyncPendingProvider {
  synced = false;
  unsyncedChanges = 1;
  destroyed = false;
  private listeners = new Map<ProviderEvent, Set<(data: never) => void>>();

  on(event: ProviderEvent, fn: (data: never) => void): void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(fn);
    this.listeners.set(event, set);
  }

  off(event: ProviderEvent, fn: (data: never) => void): void {
    this.listeners.get(event)?.delete(fn);
  }

  listenerCount(): number {
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }

  emit(event: ProviderEvent, data?: unknown): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) (fn as (d?: unknown) => void)(data);
  }

  emitSynced(): void {
    this.synced = true;
    this.emit("synced");
  }

  emitUnsynced(n: number): void {
    this.unsyncedChanges = n;
    this.emit("unsyncedChanges", { number: n });
  }

  destroy(): void {
    this.destroyed = true;
  }
}

afterEach(async () => {
  activateUser(userId);
  await closeUserResources(userId);
});

describe("syncPendingDocs", () => {
  it("clears pending only after synced and unsyncedChanges === 0", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p4";
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;
    doc.getText("body").insert(0, "pending edit");
    await persistence.setPending(true);
    await persistence.destroy();
    doc.destroy();

    const created: FakeProvider[] = [];
    let syncedDocText = "";
    const syncPromise = syncPendingDocs({
      userId,
      now: fixedNow,
      providerFactory: ({ document }) => {
        syncedDocText = document.getText("body").toString();
        const provider = new FakeProvider();
        created.push(provider);
        return provider;
      },
    });

    // Wait for IndexedDB load inside syncSingleDoc to create the fake provider.
    await vi.waitFor(() => {
      expect(created).toHaveLength(1);
    });
    const fake = created[0]!;
    expect(syncedDocText).toBe("pending edit");

    // Provider becomes synced while unsyncedChanges is still > 0: pending must remain true.
    fake.emitSynced();
    await Promise.resolve();
    const db = await openUserDb(userId);
    expect(DocRow.parse(await db.get("docs", pageId)).pending).toBe(true);
    expect(getPending().docs).toBe(1);

    // Once unsyncedChanges reaches 0, pending clears and provider is destroyed.
    fake.emitUnsynced(0);
    const count = await syncPromise;
    expect(count).toBe(1);
    expect(DocRow.parse(await db.get("docs", pageId)).pending).toBe(false);
    expect(getPending().docs).toBe(0);
    expect(fake.destroyed).toBe(true);
  });
});

describe("syncPendingDocs failure handling", () => {
  beforeEach(async () => {
    await wipeUser(userId, { storage: null });
    activateUser(userId);
  });

  async function seedPending(pageId: string): Promise<void> {
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;
    doc.getText("body").insert(0, pageId);
    await persistence.setPending(true);
    await persistence.destroy();
    doc.destroy();
  }

  const pendingOf = async (pageId: string): Promise<boolean> =>
    DocRow.parse(await (await openUserDb(userId)).get("docs", pageId)).pending;

  it("skips a doc that never syncs after the timeout and still syncs the next one", async () => {
    await seedPending("01950000-0000-7000-8000-0000000000q1");
    await seedPending("01950000-0000-7000-8000-0000000000q2");
    const created = new Map<string, FakeProvider>();
    const count = await syncPendingDocs({
      userId,
      now: fixedNow,
      timeoutMs: 30,
      providerFactory: ({ pageId }) => {
        const provider = new FakeProvider();
        // q1 is trashed server-side: never synced. q2 syncs at once.
        if (pageId.endsWith("q2")) {
          provider.synced = true;
          provider.unsyncedChanges = 0;
        }
        created.set(pageId, provider);
        return provider;
      },
    });
    expect(count).toBe(1);
    expect(await pendingOf("01950000-0000-7000-8000-0000000000q1")).toBe(true);
    expect(await pendingOf("01950000-0000-7000-8000-0000000000q2")).toBe(false);
    for (const provider of created.values()) {
      expect(provider.destroyed).toBe(true);
      expect(provider.listenerCount()).toBe(0);
    }
  });

  it("gives up at once when authentication fails or the socket closes", async () => {
    await seedPending("01950000-0000-7000-8000-0000000000q3");
    const started = Date.now();
    const count = await syncPendingDocs({
      userId,
      now: fixedNow,
      timeoutMs: 60_000,
      providerFactory: () => {
        const provider = new FakeProvider();
        queueMicrotask(() => setTimeout(() => provider.emit("authenticationFailed"), 5));
        return provider;
      },
    });
    expect(count).toBe(0);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await pendingOf("01950000-0000-7000-8000-0000000000q3")).toBe(true);
  });

  it("is single-flight per user: a reconnect during a run joins it instead of opening more providers", async () => {
    await seedPending("01950000-0000-7000-8000-0000000000q4");
    let factoryCalls = 0;
    const input = {
      userId,
      now: fixedNow,
      timeoutMs: 40,
      providerFactory: () => {
        factoryCalls += 1;
        return new FakeProvider();
      },
    };
    const first = syncPendingDocs(input);
    const second = syncPendingDocs(input);
    expect(second).toBe(first);
    await first;
    expect(factoryCalls).toBe(1);
    // After it settles a later reconnect starts a fresh run.
    await syncPendingDocs(input);
    expect(factoryCalls).toBe(2);
  });

  it("a wipe tears the headless provider down at once and leaves no doc database behind", async () => {
    await seedPending("01950000-0000-7000-8000-0000000000q5");
    let provider: FakeProvider | null = null;
    const run = syncPendingDocs({
      userId,
      now: fixedNow,
      timeoutMs: 60_000,
      providerFactory: () => {
        provider = new FakeProvider();
        return provider;
      },
    });
    await vi.waitFor(() => expect(provider).not.toBeNull());
    await wipeUser(userId, { storage: null, blockedTimeoutMs: 200 });
    expect(await run).toBe(0);
    expect((provider as FakeProvider | null)?.destroyed).toBe(true);
    const names = (await indexedDB.databases()).map((d) => d.name ?? "");
    expect(names.filter((n) => n.startsWith(`tn:v1:${userId}`))).toEqual([]);
  });
});
