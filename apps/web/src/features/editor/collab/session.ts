import { DOC_SCHEMA_VERSION, parseCollabStateless, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { HocuspocusProvider, onMessageParameters } from "@hocuspocus/provider";
import { messageYjsSyncStep2 } from "y-protocols/sync";
import * as Y from "yjs";
import type { OfflinePersistence } from "../offline/persistence.ts";
import {
  forgetSource,
  isServerReachable,
  reportReachable,
  reportUnreachable,
  subscribeReachable,
} from "../../../common/offline/connectivity.ts";
import { createCollabProvider, isEditorReady, needsOfflineConnection } from "./createProvider.ts";

export interface CollabSession {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  synced: boolean;
  ready: boolean;
  needsConnection: boolean;
}

export interface SessionStore {
  subscribe(onChange: () => void): () => void;
  get(): CollabSession | null;
}

export interface SessionArgs {
  pageId: string;
  workspaceId?: WorkspaceId;
  account: number;
  userId: UserId;
  onStateless: (payload: unknown) => void;
  origin?: string;
  isOnline?: () => boolean;
}

/** `MessageType.Sync` of the Hocuspocus protocol. */
const SYNC_MESSAGE = 0;

/** Local state is shown once the server has not synced for this long after it was loaded. */
export const LOCAL_STATE_WAIT_MS = 3_000;

const defaultIsOnline = (): boolean => globalThis.navigator?.onLine ?? true;

/** Updates refused while read-only are never acknowledged: send them again once writes are allowed. */
function statelessHandler(provider: HocuspocusProvider, forward: (payload: unknown) => void) {
  return ({ payload }: { payload: string }): void => {
    if (parseCollabStateless(payload).type === "writable") provider.forceSync();
    forward(payload);
  };
}

function isSyncStep2({ message }: onMessageParameters): boolean {
  message.readVarString();
  return message.readVarUint() === SYNC_MESSAGE && Number(message.readVarUint()) === messageYjsSyncStep2;
}

/**
 * The provider also reports `synced` when the server has acknowledged all local writes, which can happen before the
 * server's state is applied. Calls `onChange` once it reports synced and sync step 2 arrived on this connection.
 */
function watchServerSync(provider: HocuspocusProvider, onChange: () => void): () => void {
  let received = false;
  const check = (): void => {
    if (received && provider.synced) onChange();
  };
  const onMessage = (params: onMessageParameters): void => {
    if (!isSyncStep2(params)) return;
    received = true;
    // The hook runs before the update is applied, and `synced` does not fire again if an ack already set it.
    queueMicrotask(check);
  };
  const onClose = (): void => {
    received = false;
  };
  provider.on("message", onMessage);
  provider.on("synced", check);
  provider.on("close", onClose);
  return () => {
    provider.off("message", onMessage);
    provider.off("synced", check);
    provider.off("close", onClose);
  };
}

/** Providers that are disconnected. All of them share the one "collab" reachability source. */
const disconnected = new Set<HocuspocusProvider>();

/**
 * Calls `onChange` whenever the browser or server connection changes, and feeds the provider's socket status into the
 * reachability store.
 */
function watchConnectivity(provider: HocuspocusProvider, onChange: () => void): () => void {
  const onStatus = ({ status }: { status: string }): void => {
    if (status === "connected") {
      disconnected.delete(provider);
      reportReachable("collab");
    } else if (status === "disconnected") {
      disconnected.add(provider);
      reportUnreachable("collab");
    }
  };
  provider.on("status", onStatus);
  const unsubscribe = subscribeReachable(onChange);
  globalThis.addEventListener?.("online", onChange);
  globalThis.addEventListener?.("offline", onChange);
  return () => {
    globalThis.removeEventListener?.("online", onChange);
    globalThis.removeEventListener?.("offline", onChange);
    unsubscribe();
    provider.off("status", onStatus);
    disconnected.delete(provider);
    if (disconnected.size === 0) forgetSource("collab");
  };
}

/** Loads local state, then calls `onWaited` if the session is still open after the wait. */
function afterLocalLoad(
  whenLoaded: Promise<unknown> | undefined,
  onLoaded: () => void,
  onWaited: () => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  void whenLoaded?.finally(() => {
    onLoaded();
    if (!stopped) timer = setTimeout(onWaited, LOCAL_STATE_WAIT_MS);
  });
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Builds each published session from what has happened so far. */
function sessionView(
  { doc, provider, persistence }: { doc: Y.Doc; provider: HocuspocusProvider; persistence: OfflinePersistence | null },
  isOnline: () => boolean,
) {
  // `synced` is latched: a later disconnect must not unmount the editor.
  const flags = { synced: false, localLoaded: persistence === null, waited: false };
  let ready = false; // latched too: the server coming back must not unmount a local editor
  const next = (): CollabSession => {
    const { synced, waited } = flags;
    const hasLocalState = persistence?.hasLocalState() ?? false;
    const connected = isOnline() && isServerReachable();
    ready ||= isEditorReady({ synced, hasLocalState, connected, waited });
    const needsConnection = flags.localLoaded && needsOfflineConnection({ synced, hasLocalState, connected });
    return { doc, provider, synced, ready, needsConnection };
  };
  return { flags, next };
}

/**
 * One Y.Doc + provider per subscription: the connection opens when React subscribes and closes on unsubscribe,
 * so a StrictMode remount gets a fresh, live provider.
 */
export function createSessionStore(args: SessionArgs): SessionStore {
  let session: CollabSession | null = null;
  const isOnline = args.isOnline ?? defaultIsOnline;

  return {
    get: () => session,
    subscribe(onChange) {
      const doc = new Y.Doc();
      const { provider, persistence } = createCollabProvider({
        pageId: args.pageId,
        workspaceId: args.workspaceId,
        account: args.account,
        userId: args.userId,
        editorSchemaVersion: DOC_SCHEMA_VERSION,
        document: doc,
        origin: args.origin,
      });
      const view = sessionView({ doc, provider, persistence }, isOnline);
      let disposed = false;

      const publish = (): void => {
        if (disposed) return;
        session = view.next();
        onChange();
      };

      const onStateless = statelessHandler(provider, args.onStateless);
      const onSynced = (): void => {
        view.flags.synced = true;
        publish();
      };

      provider.on("stateless", onStateless);
      const unwatchSync = watchServerSync(provider, onSynced);
      const unwatchConnectivity = watchConnectivity(provider, publish);
      const stopLoad = afterLocalLoad(
        persistence?.whenLoaded,
        () => {
          view.flags.localLoaded = true;
          publish();
        },
        () => {
          view.flags.waited = true;
          publish();
        },
      );
      publish();

      return () => {
        disposed = true;
        stopLoad();
        unwatchConnectivity();
        provider.off("stateless", onStateless);
        unwatchSync();
        provider.destroy();
        doc.destroy();
        session = null;
      };
    },
  };
}
