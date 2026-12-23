import { HocuspocusProvider } from "@hocuspocus/provider";
import type { UserId, WorkspaceId } from "@tn/core/contracts";
import type * as Y from "yjs";
import { hasRecentFailure } from "../../../common/offline/connectivity.ts";
import { isUserWiped } from "../../../common/offline/db.ts";
import { syncPendingDocs } from "../offline/pending-sync.ts";
import { attachOfflinePersistence, type OfflinePersistence } from "../offline/persistence.ts";

export interface CreateProviderInput {
  pageId: string;
  account: number;
  userId: UserId;
  editorSchemaVersion: number;
  document: Y.Doc;
  /** Page origin (`https://host`); defaults to the current location. */
  origin?: string;
  /** When provided, attaches IndexedDB persistence and tracks `unsyncedChanges`. */
  workspaceId?: WorkspaceId;
}

const RETRY_MS = 2_000;

/** `/collab` URL on the page origin with the pinned account and user (the server never trusts them for rights). */
export function collabUrl(input: Omit<CreateProviderInput, "document" | "pageId">): string {
  const origin = input.origin ?? globalThis.location.origin;
  const url = new URL("/collab", origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("account", String(input.account));
  url.searchParams.set("user", input.userId);
  url.searchParams.set("editorSchemaVersion", String(input.editorSchemaVersion));
  return url.toString();
}

/**
 * Reconnect pacing. Every open or replayed page has its own socket, so while the server is failing a new one
 * waits before its first try (leaving the page in the meantime costs no attempt).
 */
export function collabRetry(): { initialDelay: number; delay: number; minDelay: number } {
  return { initialDelay: hasRecentFailure() ? RETRY_MS : 0, delay: RETRY_MS, minDelay: RETRY_MS };
}

/**
 * Editor readiness: synced with the server, or showing locally persisted Y.Doc state because the server is out of
 * reach (`connected` false) or has not answered for a while (`waited`).
 */
export function isEditorReady(state: {
  synced: boolean;
  hasLocalState: boolean;
  connected: boolean;
  waited: boolean;
}): boolean {
  return state.synced || (state.hasLocalState && (!state.connected || state.waited));
}

/** True when not connected, not synced, and without local Y.Doc state (caller should render `<NeedsConnection />`). */
export function needsOfflineConnection(state: { synced: boolean; hasLocalState: boolean; connected: boolean }): boolean {
  return !state.synced && !state.hasLocalState && !state.connected;
}

/**
 * A doc left before the server acknowledged it has no provider to finish the send: replay it headlessly.
 * The second run covers a first call that joined a run which had already listed the pending docs.
 * Offline, the reconnect replays it.
 */
async function resendPending(input: CreateProviderInput): Promise<void> {
  const { account, userId, origin } = input;
  if (isUserWiped(userId) || globalThis.navigator?.onLine === false) return;
  const replay = (): Promise<number> =>
    syncPendingDocs({
      userId,
      providerFactory: ({ pageId, document, editorSchemaVersion }) =>
        new HocuspocusProvider({
          url: collabUrl({ account, userId, origin, editorSchemaVersion }),
          name: pageId,
          document,
          ...collabRetry(),
        }),
    });
  await replay();
  await replay();
}

export interface CollabProviderHandle {
  provider: HocuspocusProvider;
  persistence: OfflinePersistence | null;
}

/** Creates the HocuspocusProvider and returns its attached offline persistence handle when `workspaceId` is set. */
export function createCollabProvider(input: CreateProviderInput): CollabProviderHandle {
  const persistence =
    input.workspaceId === undefined
      ? null
      : attachOfflinePersistence(input.document, {
          userId: input.userId,
          workspaceId: input.workspaceId,
          pageId: input.pageId,
        });
  const provider = new HocuspocusProvider({
    url: collabUrl(input),
    name: input.pageId,
    document: input.document,
    ...collabRetry(),
  });
  if (persistence === null) return { provider, persistence: null };

  const onUnsynced = ({ number }: { number: number }): void => {
    void persistence.setPending(number > 0);
  };
  provider.on("unsyncedChanges", onUnsynced);

  const originalDestroy = provider.destroy.bind(provider);
  provider.destroy = (): void => {
    provider.off("unsyncedChanges", onUnsynced);
    const unsent = provider.unsyncedChanges > 0;
    // Queued before `destroy`, which drops writes that have not started.
    const marked = unsent ? persistence.setPending(true) : null;
    originalDestroy();
    if (marked === null) {
      void persistence.destroy();
      return;
    }
    void marked
      .then(() => persistence.destroy())
      .then(() => resendPending(input))
      .catch((err: unknown) => console.error("pending doc sync failed", err));
  };
  return { provider, persistence };
}

/** Creates the HocuspocusProvider, attaching IndexedDB persistence before connecting when `workspaceId` is set. */
export function createProvider(input: CreateProviderInput): HocuspocusProvider {
  return createCollabProvider(input).provider;
}
