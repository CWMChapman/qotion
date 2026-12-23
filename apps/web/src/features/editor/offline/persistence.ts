import type { UserId, WorkspaceId } from "@tn/core/contracts";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { DocRow, getUserDb, isUserWiped, registerUserResource } from "../../../common/offline/db.ts";
import { docName } from "../../../common/offline/keys.ts";
import { setDocPending } from "../../../common/offline/pending.ts";

export interface AttachOfflinePersistenceInput {
  userId: UserId;
  workspaceId: WorkspaceId;
  pageId: string;
  now?: () => string;
}

export interface OfflinePersistence {
  docName: string;
  whenLoaded: Promise<void>;
  hasLocalState: () => boolean;
  setPending: (pending: boolean) => Promise<void>;
  destroy: () => Promise<void>;
}

const defaultNow = (): string => new Date().toISOString();

async function registerDocRow(
  input: AttachOfflinePersistenceInput,
  name: string,
  now: () => string,
): Promise<void> {
  const db = await getUserDb(input.userId);
  const existing = DocRow.safeParse(await db.get("docs", input.pageId));
  const pending = existing.success ? existing.data.pending : false;
  await db.put(
    "docs",
    { v: 1, docName: name, workspaceId: input.workspaceId, pending, updatedAt: now() },
    input.pageId,
  );
  if (pending) setDocPending(input.userId, input.pageId, true);
}

/**
 * Attaches y-indexeddb persistence to a Y.Doc for one page, records it in the user's `docs` registry,
 * and registers its cleanup with `registerUserResource` so a wipe can close it before deleting IndexedDB.
 */
export function attachOfflinePersistence(
  ydoc: Y.Doc,
  input: AttachOfflinePersistenceInput,
): OfflinePersistence {
  const name = docName(input.userId, input.pageId);
  const now = input.now ?? defaultNow;
  const persistence = new IndexeddbPersistence(name, ydoc);
  let destroyed = false;
  let destroyPromise: Promise<void> | null = null;

  const whenLoaded = (async () => {
    await persistence.whenSynced;
    if (destroyed) return;
    await registerDocRow(input, name, now);
  })();

  // Writes of one doc's pending flag run in call order on the shared connection, so the last call wins.
  let lastWrite: Promise<void> = Promise.resolve();
  const setPending = (pending: boolean): Promise<void> => {
    if (!isUserWiped(input.userId)) setDocPending(input.userId, input.pageId, pending);
    const write = lastWrite.then(async () => {
      if (destroyed) return;
      try {
        const db = await getUserDb(input.userId);
        if (destroyed) return;
        await db.put(
          "docs",
          { v: 1, docName: name, workspaceId: input.workspaceId, pending, updatedAt: now() },
          input.pageId,
        );
      } catch {
        // The user's database is closed or wiped (sign-out): there is nothing left to mark.
      }
    });
    lastWrite = write;
    return write;
  };

  let unregister = (): void => {};
  const destroy = (): Promise<void> => {
    if (destroyPromise !== null) return destroyPromise;
    destroyed = true;
    unregister();
    destroyPromise = persistence.destroy();
    return destroyPromise;
  };
  unregister = registerUserResource(input.userId, destroy);

  return {
    docName: name,
    whenLoaded,
    hasLocalState: () => Y.encodeStateVector(ydoc).byteLength > 1 || ydoc.store.clients.size > 0,
    setPending,
    destroy,
  };
}
