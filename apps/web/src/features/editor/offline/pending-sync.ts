import { DOC_SCHEMA_VERSION, parseCollabStateless, type UserId } from "@tn/core/contracts";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { DocRow, getUserDb, isUserWiped, registerUserResource } from "../../../common/offline/db.ts";
import { setDocPending } from "../../../common/offline/pending.ts";

export interface SyncPendingProvider {
  synced: boolean;
  unsyncedChanges: number;
  on(event: "synced", fn: () => void): void;
  on(event: "unsyncedChanges", fn: (data: { number: number }) => void): void;
  on(event: "authenticationFailed" | "close", fn: () => void): void;
  off(event: "synced", fn: () => void): void;
  off(event: "unsyncedChanges", fn: (data: { number: number }) => void): void;
  off(event: "authenticationFailed" | "close", fn: () => void): void;
  destroy(): void;
}

/** The provider's server messages (HocuspocusProvider emits them; used to spot a trashed page). */
interface StatelessEvents {
  on(event: "stateless", fn: (data: { payload: string }) => void): void;
  off(event: "stateless", fn: (data: { payload: string }) => void): void;
}

function emitsStateless(provider: object): provider is StatelessEvents {
  return "on" in provider && "off" in provider;
}

export type PendingProviderFactory = (input: {
  pageId: string;
  userId: UserId;
  document: Y.Doc;
  editorSchemaVersion: number;
}) => SyncPendingProvider;

/** One doc's flush may take this long (connect, auth, sync) before it is skipped until the next reconnect. */
export const PENDING_DOC_TIMEOUT_MS = 15_000;

export interface SyncPendingDocsInput {
  userId: UserId;
  providerFactory: PendingProviderFactory;
  now?: () => string;
  timeoutMs?: number;
}

interface PendingDocEntry {
  pageId: string;
  row: DocRow;
}

const defaultNow = (): string => new Date().toISOString();

/** `trashed`: the server refuses this doc's updates, so there is nothing to keep waiting for. */
type FlushResult = "flushed" | "trashed" | "failed";

/** Resolves once synced with nothing unsent, on a trashed-page refusal, or on timeout / refused auth / closed socket. */
function waitForProviderFlush(
  provider: SyncPendingProvider,
  timeoutMs: number,
  onCancel: (cancel: () => void) => void,
): Promise<FlushResult> {
  if (provider.synced && provider.unsyncedChanges === 0) return Promise.resolve("flushed");
  const server = emitsStateless(provider) ? provider : null;
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = (result: FlushResult): void => {
      if (timer !== null) clearTimeout(timer);
      provider.off("synced", check);
      provider.off("unsyncedChanges", check);
      provider.off("authenticationFailed", fail);
      provider.off("close", fail);
      server?.off("stateless", refused);
      resolve(result);
    };
    const check = (): void => {
      if (provider.synced && provider.unsyncedChanges === 0) done("flushed");
    };
    const fail = (): void => done("failed");
    const refused = ({ payload }: { payload: string }): void => {
      const message = parseCollabStateless(payload);
      if (message.type === "read-only" && message.reason === "trashed") done("trashed");
    };
    server?.on("stateless", refused);
    provider.on("synced", check);
    provider.on("unsyncedChanges", check);
    provider.on("authenticationFailed", fail);
    provider.on("close", fail);
    timer = setTimeout(fail, timeoutMs);
    onCancel(fail);
  });
}

async function listPendingDocs(userId: UserId): Promise<PendingDocEntry[]> {
  const db = await getUserDb(userId);
  const keys = await db.getAllKeys("docs");
  const entries: PendingDocEntry[] = [];
  for (const key of keys) {
    const parsed = DocRow.safeParse(await db.get("docs", key));
    if (parsed.success && parsed.data.pending) {
      entries.push({ pageId: key, row: parsed.data });
    }
  }
  return entries;
}

/** Returns whether the doc was flushed. Its `pending` flag clears then, or when the page is in Trash. */
async function syncSingleDoc(
  entry: PendingDocEntry,
  input: SyncPendingDocsInput,
  now: () => string,
): Promise<boolean> {
  // A wipe ran since the list was read: opening the doc database now would recreate it.
  if (isUserWiped(input.userId)) return false;
  const doc = new Y.Doc();
  const persistence = new IndexeddbPersistence(entry.row.docName, doc);
  let provider: SyncPendingProvider | null = null;
  let released = false;
  let cancelWait: () => void = () => {};
  // Closed by a wipe too, so the doc database is not held open (blocked) while the user's data is deleted.
  const release = async (): Promise<void> => {
    if (released) return;
    released = true;
    cancelWait();
    unregister();
    provider?.destroy();
    await persistence.destroy();
    doc.destroy();
  };
  const unregister = registerUserResource(input.userId, release);
  try {
    await persistence.whenSynced;
    if (released) return false;
    provider = input.providerFactory({
      pageId: entry.pageId,
      userId: input.userId,
      document: doc,
      editorSchemaVersion: DOC_SCHEMA_VERSION,
    });
    const result = await waitForProviderFlush(provider, input.timeoutMs ?? PENDING_DOC_TIMEOUT_MS, (cancel) => {
      cancelWait = cancel;
    });
    if (result === "failed" || released) return false;
    const db = await getUserDb(input.userId);
    await db.put("docs", { ...entry.row, pending: false, updatedAt: now() }, entry.pageId);
    setDocPending(input.userId, entry.pageId, false);
    return result === "flushed";
  } finally {
    await release();
  }
}

const inFlight = new Map<UserId, Promise<number>>();

/**
 * Replays locally persisted Y.Doc updates for any doc marked `pending` in `UserDb.docs`
 * by opening a headless provider, waiting for `synced` and `unsyncedChanges === 0`, and clearing `pending`.
 * A doc that does not flush in time (access revoked, refused) is skipped and stays pending; a trashed one
 * stops counting as pending (its updates stay stored locally); the rest still sync. One run per user at a time: a reconnect while a run is going joins it. Returns the number of docs flushed.
 */
export function syncPendingDocs(input: SyncPendingDocsInput): Promise<number> {
  const running = inFlight.get(input.userId);
  if (running !== undefined) return running;
  const now = input.now ?? defaultNow;
  const run = (async (): Promise<number> => {
    let flushed = 0;
    for (const entry of await listPendingDocs(input.userId)) {
      if (isUserWiped(input.userId)) break;
      if (await syncSingleDoc(entry, input, now)) flushed += 1;
    }
    return flushed;
  })().finally(() => {
    inFlight.delete(input.userId);
  });
  inFlight.set(input.userId, run);
  return run;
}
