import type { ApiTokenInfo, CreateApiTokenRequest, CreateApiTokenResponse } from "@tn/core/contracts";
import { ApiError, fieldErrors } from "../../../common/api/index.ts";
import { validationMessage } from "../../../common/api/validation.ts";
import { apiTokensApi, type ApiTokensApi, type ApiTokensContext } from "./api.ts";

export interface ApiTokensState {
  tokens: readonly ApiTokenInfo[];
  loading: boolean;
  pendingIds: readonly string[];
  error: string | null;
}

export interface ApiTokensStore {
  getState(): ApiTokensState;
  subscribe(listener: () => void): () => void;
  actions: {
    setContext(ctx: ApiTokensContext | null): void;
    load(ctx?: ApiTokensContext): Promise<void>;
    /** Returns the secret to the caller only; the store keeps the listed info, never the token. */
    createToken(input: CreateApiTokenRequest, ctx?: ApiTokensContext): Promise<CreateApiTokenResponse>;
    revoke(tokenId: string, ctx?: ApiTokensContext): Promise<void>;
    reset(): void;
  };
}

export interface ApiTokensStoreOptions {
  api?: ApiTokensApi;
}

interface StoreInternals {
  api: ApiTokensApi;
  listeners: Set<() => void>;
  state: ApiTokensState;
  ctx: ApiTokensContext | null;
  requestSeq: number;
}

function initialState(): ApiTokensState {
  return { tokens: [], loading: false, pendingIds: [], error: null };
}

function setState(internals: StoreInternals, patch: Partial<ApiTokensState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

function isTokenLimit(details: unknown): boolean {
  return typeof details === "object" && details !== null && "reason" in details && details.reason === "TOKEN_LIMIT";
}

export type TokenAction = "load" | "create" | "revoke";

const FAILED_TEXT: Readonly<Record<TokenAction, string>> = {
  load: "Couldn't load API tokens. Try again.",
  create: "Couldn't create the token. Try again.",
  revoke: "Couldn't revoke the token. Try again.",
};

/** Shared with the create dialog, which shows the message next to its form. */
export function describeTokenError(err: unknown, action: TokenAction): string {
  if (err instanceof ApiError) {
    if (isTokenLimit(err.details)) return "This workspace already has 20 active tokens. Revoke one first.";
    if (err.code === "NOT_FOUND" && action === "load") return "API tokens aren't available here — reload Settings";
    if (err.code === "VALIDATION_FAILED") {
      return fieldErrors(err)["expiresAt"] === undefined ? validationMessage(err.details) : "Expiry must be in the future";
    }
    return FAILED_TEXT[action];
  }
  if (err instanceof Error) return err.message;
  return "Request failed";
}

async function runLoad(internals: StoreInternals, ctx: ApiTokensContext): Promise<void> {
  const seq = ++internals.requestSeq;
  setState(internals, { loading: true, error: null });
  try {
    const tokens = await internals.api.listApiTokens(ctx);
    if (seq !== internals.requestSeq) return;
    setState(internals, { tokens, loading: false });
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    setState(internals, { loading: false, error: describeTokenError(err, "load") });
  }
}

async function runCreate(
  internals: StoreInternals,
  input: CreateApiTokenRequest,
  explicitCtx?: ApiTokensContext,
): Promise<CreateApiTokenResponse> {
  const ctx = explicitCtx ?? internals.ctx;
  if (ctx === null) throw new Error("API tokens are not loaded");
  const res = await internals.api.createApiToken({ ...ctx, input });
  setState(internals, { tokens: [res.info, ...internals.state.tokens], error: null });
  return res;
}

/**
 * Optimistic revoke: the row leaves at once and returns at its old index if the server refuses.
 * NOT_FOUND means the token is already gone (revoked elsewhere), so the row stays removed.
 */
async function runRevoke(internals: StoreInternals, tokenId: string, explicitCtx?: ApiTokensContext): Promise<void> {
  const ctx = explicitCtx ?? internals.ctx;
  const previous = internals.state.tokens;
  const index = previous.findIndex((t) => t.id === tokenId);
  const removed = previous[index];
  if (ctx === null || removed === undefined) return;

  setState(internals, {
    tokens: previous.filter((t) => t.id !== tokenId),
    pendingIds: [...internals.state.pendingIds, tokenId],
    error: null,
  });
  try {
    await internals.api.revokeApiToken({ ...ctx, tokenId });
    setState(internals, { pendingIds: internals.state.pendingIds.filter((id) => id !== tokenId) });
  } catch (err) {
    if (err instanceof ApiError && err.code === "NOT_FOUND") {
      setState(internals, { pendingIds: internals.state.pendingIds.filter((id) => id !== tokenId) });
      return;
    }
    const restored = [...internals.state.tokens];
    restored.splice(index, 0, removed);
    setState(internals, {
      tokens: restored,
      pendingIds: internals.state.pendingIds.filter((id) => id !== tokenId),
      error: describeTokenError(err, "revoke"),
    });
  }
}

export function createApiTokensStore(options: ApiTokensStoreOptions = {}): ApiTokensStore {
  const internals: StoreInternals = {
    api: options.api ?? apiTokensApi,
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
      createToken: (input, ctx) => runCreate(internals, input, ctx),
      revoke: (tokenId, ctx) => runRevoke(internals, tokenId, ctx),
      reset: () => {
        internals.requestSeq += 1;
        internals.ctx = null;
        setState(internals, initialState());
      },
    },
  };
}

export const apiTokensStore = createApiTokensStore();
