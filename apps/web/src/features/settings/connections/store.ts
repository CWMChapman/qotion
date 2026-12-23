import type { ConsentId, McpConnection, WorkspaceId } from "@tn/core/contracts";
import { ApiError } from "../../../common/api/index.ts";
import { connectionsApi, type ConnectionsApi, type ConnectionsContext } from "./api.ts";

export interface ConnectionsState {
  connections: readonly McpConnection[];
  loading: boolean;
  pendingIds: readonly ConsentId[];
  error: string | null;
}

export interface ConnectionsStore {
  getState(): ConnectionsState;
  subscribe(listener: () => void): () => void;
  actions: {
    setContext(ctx: ConnectionsContext | null): void;
    load(ctx?: ConnectionsContext): Promise<void>;
    revoke(consentId: ConsentId, ctx?: ConnectionsContext): Promise<void>;
    /** Replaces a connection's workspaces; throws (and keeps the old row) when the server refuses. */
    updateConnection(consentId: ConsentId, workspaceIds: readonly WorkspaceId[], ctx?: ConnectionsContext): Promise<void>;
    reset(): void;
  };
}

export interface ConnectionsStoreOptions {
  api?: ConnectionsApi;
}

interface StoreInternals {
  api: ConnectionsApi;
  listeners: Set<() => void>;
  state: ConnectionsState;
  ctx: ConnectionsContext | null;
  requestSeq: number;
}

function initialState(): ConnectionsState {
  return { connections: [], loading: false, pendingIds: [], error: null };
}

function setState(internals: StoreInternals, patch: Partial<ConnectionsState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

function toErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message || "Request failed";
  if (err instanceof Error) return err.message;
  return "Request failed";
}

async function runLoad(internals: StoreInternals, ctx: ConnectionsContext): Promise<void> {
  const seq = ++internals.requestSeq;
  setState(internals, { loading: true, error: null });
  try {
    const connections = await internals.api.listConnections(ctx);
    if (seq !== internals.requestSeq) return;
    setState(internals, { connections, loading: false });
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    setState(internals, { loading: false, error: toErrorMessage(err) });
  }
}

/** Optimistic revoke: the row leaves at once and returns at its old index if the server refuses. */
async function runRevoke(
  internals: StoreInternals,
  consentId: ConsentId,
  explicitCtx?: ConnectionsContext,
): Promise<void> {
  const ctx = explicitCtx ?? internals.ctx;
  const previous = internals.state.connections;
  const index = previous.findIndex((c) => c.consentId === consentId);
  if (ctx === null || index === -1) return;
  const removed = previous[index];
  if (removed === undefined) return;

  setState(internals, {
    connections: previous.filter((c) => c.consentId !== consentId),
    pendingIds: [...internals.state.pendingIds, consentId],
    error: null,
  });
  try {
    await internals.api.revokeConnection({ ...ctx, consentId });
    setState(internals, { pendingIds: internals.state.pendingIds.filter((id) => id !== consentId) });
  } catch (err) {
    const restored = [...internals.state.connections];
    restored.splice(index, 0, removed);
    setState(internals, {
      connections: restored,
      pendingIds: internals.state.pendingIds.filter((id) => id !== consentId),
      error: toErrorMessage(err),
    });
  }
}

interface UpdateInput {
  consentId: ConsentId;
  workspaceIds: readonly WorkspaceId[];
  ctx?: ConnectionsContext;
}

/** Saves a new workspace set for a connection; the row is replaced by the server's answer. */
async function runUpdate(internals: StoreInternals, input: UpdateInput): Promise<void> {
  const ctx = input.ctx ?? internals.ctx;
  const { consentId } = input;
  // The caller closes its dialog on success, so a save that never ran must say so.
  if (ctx === null || !internals.state.connections.some((c) => c.consentId === consentId)) {
    throw new Error("This connection is no longer listed. Reload and try again.");
  }

  setState(internals, { pendingIds: [...internals.state.pendingIds, consentId], error: null });
  try {
    const updated = await internals.api.updateConnection({ ...ctx, consentId, workspaceIds: input.workspaceIds });
    setState(internals, {
      connections: internals.state.connections.map((c) => (c.consentId === consentId ? updated : c)),
      pendingIds: internals.state.pendingIds.filter((id) => id !== consentId),
    });
  } catch (err) {
    // The dialog shows the error; the store's `error` is the tab's load/revoke banner.
    setState(internals, { pendingIds: internals.state.pendingIds.filter((id) => id !== consentId) });
    throw err;
  }
}

export function createConnectionsStore(options: ConnectionsStoreOptions = {}): ConnectionsStore {
  const internals: StoreInternals = {
    api: options.api ?? connectionsApi,
    listeners: new Set(),
    state: initialState(),
    ctx: null,
    requestSeq: 0,
  };
  return {
    getState: () => internals.state,
    subscribe(listener) {
      internals.listeners.add(listener);
      return () => internals.listeners.delete(listener);
    },
    actions: {
      setContext: (ctx) => {
        internals.ctx = ctx;
      },
      load: async (ctx) => {
        const resolved = ctx ?? internals.ctx;
        if (resolved === null) return;
        await runLoad(internals, resolved);
      },
      revoke: (consentId, ctx) => runRevoke(internals, consentId, ctx),
      updateConnection: (consentId, workspaceIds, ctx) => runUpdate(internals, { consentId, workspaceIds, ctx }),
      reset: () => {
        internals.requestSeq += 1;
        internals.ctx = null;
        setState(internals, initialState());
      },
    },
  };
}

export const connectionsStore = createConnectionsStore();
