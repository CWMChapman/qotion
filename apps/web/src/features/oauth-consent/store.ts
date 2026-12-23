import type { OAuthConsentInfo, WorkspaceId, WorkspaceSummary } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { type ConsentAccountContext, oauthConsentApi, type OAuthConsentApi } from "./api.ts";

export interface OAuthConsentState {
  loading: boolean;
  submitting: boolean;
  info: OAuthConsentInfo | null;
  workspaces: readonly WorkspaceSummary[];
  selectedIds: readonly WorkspaceId[];
  error: string | null;
  errorCode: string | null;
}

export interface OAuthConsentStore {
  getState(): OAuthConsentState;
  subscribe(listener: () => void): () => void;
  actions: {
    load(ctx: ConsentAccountContext, oauthQuery: string): Promise<void>;
    toggleWorkspace(id: WorkspaceId): void;
    allow(ctx: ConsentAccountContext, oauthQuery: string): Promise<void>;
    cancel(ctx: ConsentAccountContext, oauthQuery: string): Promise<void>;
    reset(): void;
  };
}

export interface OAuthConsentStoreOptions {
  api?: OAuthConsentApi;
  navigate?: (url: string) => void;
}

interface StoreInternals {
  api: OAuthConsentApi;
  navigate: (url: string) => void;
  listeners: Set<() => void>;
  state: OAuthConsentState;
  requestSeq: number;
}

function initialState(): OAuthConsentState {
  return {
    loading: false,
    submitting: false,
    info: null,
    workspaces: [],
    selectedIds: [],
    error: null,
    errorCode: null,
  };
}

function setState(internals: StoreInternals, patch: Partial<OAuthConsentState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

function parseError(err: unknown): { message: string; code: string | null } {
  if (err instanceof ApiError) {
    return { message: err.message || err.code, code: err.code };
  }
  if (err instanceof Error) return { message: err.message, code: null };
  return { message: "Request failed", code: null };
}

/** Validates that a consent redirect target uses `http:` or `https:` before navigating. */
export function isSafeRedirectUri(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** Returns true when the user can submit consent (loaded, idle, at least one workspace selected). */
export function canAllow(state: OAuthConsentState): boolean {
  return !state.loading && !state.submitting && state.info !== null && state.selectedIds.length > 0;
}

async function runLoad(internals: StoreInternals, ctx: ConsentAccountContext, oauthQuery: string): Promise<void> {
  const seq = ++internals.requestSeq;
  setState(internals, { loading: true, error: null, errorCode: null });
  try {
    const [info, workspaces] = await Promise.all([
      internals.api.getConsentInfo(ctx, oauthQuery),
      internals.api.listWorkspaces(ctx),
    ]);
    if (seq !== internals.requestSeq) return;
    setState(internals, {
      loading: false,
      info,
      workspaces,
      selectedIds: [],
      error: null,
      errorCode: null,
    });
  } catch (err) {
    if (seq !== internals.requestSeq) return;
    const { message, code } = parseError(err);
    setState(internals, { loading: false, error: message, errorCode: code });
  }
}

async function runSubmit(
  internals: StoreInternals,
  params: { ctx: ConsentAccountContext; oauthQuery: string; accept: boolean },
): Promise<void> {
  const { state } = internals;
  if (state.submitting) return;
  if (params.accept && state.selectedIds.length === 0) return;

  const workspaceIds = params.accept
    ? [...state.selectedIds]
    : state.selectedIds.length > 0
      ? [...state.selectedIds]
      : state.workspaces.slice(0, 1).map((w) => w.id);

  setState(internals, { submitting: true, error: null, errorCode: null });
  try {
    const res = await internals.api.submitConsent(params.ctx, {
      workspaceIds,
      oauthQuery: params.oauthQuery,
      accept: params.accept,
    });
    if (!isSafeRedirectUri(res.redirectUri)) {
      setState(internals, {
        submitting: false,
        error: "Blocked unsafe redirect URI.",
        errorCode: "INVALID_REDIRECT_URI",
      });
      return;
    }
    internals.navigate(res.redirectUri);
  } catch (err) {
    const { message, code } = parseError(err);
    setState(internals, { submitting: false, error: message, errorCode: code });
  }
}

/** Creates an OAuth consent store with injectable API and navigation for tests. */
export function createOAuthConsentStore(options: OAuthConsentStoreOptions = {}): OAuthConsentStore {
  const internals: StoreInternals = {
    api: options.api ?? oauthConsentApi,
    navigate: options.navigate ?? ((url) => window.location.assign(url)),
    listeners: new Set(),
    state: initialState(),
    requestSeq: 0,
  };

  return {
    getState: () => internals.state,
    subscribe: (listener) => {
      internals.listeners.add(listener);
      return () => {
        internals.listeners.delete(listener);
      };
    },
    actions: {
      load: (ctx, oauthQuery) => runLoad(internals, ctx, oauthQuery),
      toggleWorkspace: (id) => {
        const current = internals.state.selectedIds;
        const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
        setState(internals, { selectedIds: next });
      },
      allow: (ctx, oauthQuery) => runSubmit(internals, { ctx, oauthQuery, accept: true }),
      cancel: (ctx, oauthQuery) => runSubmit(internals, { ctx, oauthQuery, accept: false }),
      reset: () => {
        internals.requestSeq++;
        setState(internals, initialState());
      },
    },
  };
}

export const oauthConsentStore = createOAuthConsentStore();
