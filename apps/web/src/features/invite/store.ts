import type { AcceptInvitationResponse, InvitationId, MyInvitation } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import {
  acceptMyInvitation,
  declineMyInvitation,
  listMyInvitations,
  type InviteCallOptions,
} from "./api.ts";

export interface InvitesApi {
  list(opts: InviteCallOptions): Promise<readonly MyInvitation[]>;
  accept(invitationId: InvitationId, opts: InviteCallOptions): Promise<AcceptInvitationResponse>;
  decline(invitationId: InvitationId, opts: InviteCallOptions): Promise<void>;
}

export const invitesApi: InvitesApi = {
  list: listMyInvitations,
  accept: acceptMyInvitation,
  decline: declineMyInvitation,
};

export interface InvitesState {
  items: readonly MyInvitation[];
  loading: boolean;
  pendingIds: readonly InvitationId[];
  error: string | null;
}

export interface InvitesStore {
  getState(): InvitesState;
  subscribe(listener: () => void): () => void;
  actions: {
    setContext(ctx: InviteCallOptions | null): void;
    load(ctx?: InviteCallOptions): Promise<void>;
    /** Accepts and drops the row; on a terminal error the row is dropped too. */
    accept(invitationId: InvitationId, ctx?: InviteCallOptions): Promise<AcceptInvitationResponse>;
    /** Declines and drops the row; on a terminal error the row is dropped too. */
    decline(invitationId: InvitationId, ctx?: InviteCallOptions): Promise<void>;
    clearError(): void;
    reset(): void;
  };
}

export interface InvitesStoreOptions {
  api?: InvitesApi;
}

interface StoreInternals {
  api: InvitesApi;
  listeners: Set<() => void>;
  state: InvitesState;
  ctx: InviteCallOptions | null;
  requestSeq: number;
}

function initialState(): InvitesState {
  return { items: [], loading: false, pendingIds: [], error: null };
}

function setState(internals: StoreInternals, patch: Partial<InvitesState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

const TERMINAL_CODES = new Set([
  "INVITE_INVALID",
  "INVITE_EXPIRED",
  "INVITE_USED",
  "INVITE_REVOKED",
  "INVITE_EMAIL_MISMATCH",
  "FORBIDDEN",
]);

function isTerminal(err: unknown): boolean {
  return err instanceof ApiError && TERMINAL_CODES.has(err.code);
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case "INVITE_INVALID":
      case "INVITE_REVOKED":
      case "INVITE_EXPIRED":
        return "This invitation is no longer valid.";
      case "INVITE_USED":
        return "This invitation was already used.";
      case "INVITE_EMAIL_MISMATCH":
        return "This invitation is for a different email address.";
      case "FORBIDDEN":
        return "You can't act on this invitation.";
      default:
        return err.message;
    }
  }
  if (err instanceof Error) return err.message;
  return "Invitation request failed";
}

function withoutId(ids: readonly InvitationId[], target: InvitationId): InvitationId[] {
  return ids.filter((id) => id !== target);
}

function removeItem(items: readonly MyInvitation[], target: InvitationId): MyInvitation[] {
  return items.filter((item) => item.id !== target);
}

async function runLoad(internals: StoreInternals, ctx: InviteCallOptions): Promise<void> {
  const seq = ++internals.requestSeq;
  setState(internals, { loading: true, error: null });
  try {
    const items = await internals.api.list(ctx);
    if (seq !== internals.requestSeq) return;
    setState(internals, { items, loading: false });
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    // Keep the rows shown before: a failed refresh must not hide invitations.
    setState(internals, { loading: false, error: errorMessage(err) });
  }
}

async function runAccept(
  internals: StoreInternals,
  invitationId: InvitationId,
  explicitCtx?: InviteCallOptions,
): Promise<AcceptInvitationResponse> {
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) throw new Error("No account context");
  setState(internals, { pendingIds: [...internals.state.pendingIds, invitationId], error: null });
  try {
    const res = await internals.api.accept(invitationId, ctx);
    setState(internals, {
      items: removeItem(internals.state.items, invitationId),
      pendingIds: withoutId(internals.state.pendingIds, invitationId),
    });
    return res;
  } catch (err) {
    setState(internals, {
      items: isTerminal(err) ? removeItem(internals.state.items, invitationId) : internals.state.items,
      pendingIds: withoutId(internals.state.pendingIds, invitationId),
      error: errorMessage(err),
    });
    throw err;
  }
}

async function runDecline(
  internals: StoreInternals,
  invitationId: InvitationId,
  explicitCtx?: InviteCallOptions,
): Promise<void> {
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) throw new Error("No account context");
  setState(internals, { pendingIds: [...internals.state.pendingIds, invitationId], error: null });
  try {
    await internals.api.decline(invitationId, ctx);
    setState(internals, {
      items: removeItem(internals.state.items, invitationId),
      pendingIds: withoutId(internals.state.pendingIds, invitationId),
    });
  } catch (err) {
    setState(internals, {
      items: isTerminal(err) ? removeItem(internals.state.items, invitationId) : internals.state.items,
      pendingIds: withoutId(internals.state.pendingIds, invitationId),
      error: errorMessage(err),
    });
    throw err;
  }
}

export function createInvitesStore(options: InvitesStoreOptions = {}): InvitesStore {
  const internals: StoreInternals = {
    api: options.api ?? invitesApi,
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
        const prev = internals.ctx;
        internals.ctx = ctx;
        if (prev?.account === ctx?.account && prev?.userId === ctx?.userId) return;
        // Another account (or none): its invitations must not show, even if the next load fails.
        internals.requestSeq += 1;
        setState(internals, initialState());
      },
      load: async (ctx) => {
        const resolved = ctx ?? internals.ctx;
        if (resolved === null) return;
        await runLoad(internals, resolved);
      },
      accept: (invitationId, ctx) => runAccept(internals, invitationId, ctx),
      decline: (invitationId, ctx) => runDecline(internals, invitationId, ctx),
      clearError: () => setState(internals, { error: null }),
      reset: () => {
        internals.requestSeq += 1;
        internals.ctx = null;
        setState(internals, initialState());
      },
    },
  };
}

export type { MyInvitation };
