import {
  ACCOUNT_HEADER,
  ApiError as ApiErrorSchema,
  IF_MATCH_HEADER,
  MUTATION_HEADER,
  USER_HEADER,
  type UserId,
} from "@tn/core/contracts";
import { resolveOfflineUserId, saveOfflineAccounts } from "../offline/accounts.ts";
import { OFFLINE_NOT_CACHED, OfflineError } from "../offline/errors.ts";
import { lockUser } from "../offline/sessionLock.ts";
import type { AccountDirectory } from "./accounts.ts";
import { ApiError, isNavigatorOffline, isNetworkFailure } from "./errors.ts";
import { reportingFetch } from "./reportingFetch.ts";
import { validationMessage } from "./validation.ts";
import type { ReadCache } from "./read-cache.ts";

export { probeWorkspaceAccess, type ProbeWorkspaceAccessDeps } from "../offline/revocation.ts";

export interface ResponseSchema<T> {
  parse(data: unknown): T;
}

export type HttpMethod = "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * A session route is always pinned to the user the caller means (`userId`), never to "whoever is at that
 * index right now": an index shift must fail as ACCOUNT_MISMATCH and move or lose the account, not act as
 * another user. Routes that take no pin go through `sendUnpinned`.
 */
export interface SendOptions {
  account: number;
  userId: UserId;
  clientMutationId?: string;
  ifMatch?: number;
  /** The request must outlive a page that is being unloaded. */
  keepalive?: boolean;
}

export interface GetOptions {
  account: number;
  /** The user the caller means; omitted, the directory's user at `account` is pinned. */
  userId?: UserId;
  /** Only the server's answer will do: a failed request fails instead of falling back to the offline copy. */
  fresh?: boolean;
}

export interface ApiClientOptions {
  fetch: typeof globalThis.fetch;
  accounts: AccountDirectory;
  onAccountMoved?: (from: number, to: number) => void;
  onAccountLost?: (userId: UserId) => void;
}

export interface ApiClient {
  get<T>(path: string, schema: ResponseSchema<T>, opts: GetOptions): Promise<T>;
  /** A GET that answers a file. It never comes from the offline copy; a download cut off part-way fails. */
  download(path: string, opts: { account: number; userId: UserId }): Promise<Blob>;
  /** A GET on a public route: no account pin headers (e.g. `/api/v1/meta`). */
  getUnpinned<T>(path: string, schema: ResponseSchema<T>): Promise<T>;
  /** A write on a device or public route (sign-in): no account pin headers, so no pin to go stale. */
  sendUnpinned<T>(method: HttpMethod, path: string, body: unknown, schema: ResponseSchema<T>): Promise<T>;
  send<T>(
    method: HttpMethod,
    path: string,
    body: unknown,
    schema: ResponseSchema<T>,
    opts: SendOptions,
  ): Promise<T>;
  setReadCache(cache: ReadCache | null): void;
}

function buildHeaders(params: {
  account: number | null;
  userId: UserId | null;
  clientMutationId?: string;
  ifMatch?: number;
  hasBody: boolean;
}): Headers {
  const headers = new Headers();
  if (params.account !== null) headers.set(ACCOUNT_HEADER, String(params.account));
  if (params.userId !== null) headers.set(USER_HEADER, params.userId);
  if (params.clientMutationId !== undefined) headers.set(MUTATION_HEADER, params.clientMutationId);
  if (params.ifMatch !== undefined) headers.set(IF_MATCH_HEADER, String(params.ifMatch));
  if (params.hasBody) headers.set("content-type", "application/json");
  return headers;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  try {
    const raw: unknown = await res.json();
    const parsed = ApiErrorSchema.safeParse(raw);
    if (parsed.success) {
      const { code, message, requestId, details } = parsed.data.error;
      // The server's text for this code ("Invalid request") says nothing to a user.
      const text = code === "VALIDATION_FAILED" ? validationMessage(details) : message;
      return new ApiError(code, text, { status: res.status, requestId, details });
    }
  } catch {
    // Non-JSON error body; fall back to HTTP status text.
  }
  return new ApiError("HTTP_ERROR", res.statusText || `HTTP ${res.status}`, { status: res.status });
}

async function resolvePinnedUser(
  accounts: AccountDirectory,
  account: number,
  explicitUserId?: UserId,
): Promise<{ userId: UserId | null; offline: boolean }> {
  if (explicitUserId !== undefined) return { userId: explicitUserId, offline: false };
  const existing = accounts.userIdFor(account);
  if (existing !== null) return { userId: existing, offline: false };
  if (isNavigatorOffline()) return { userId: resolveOfflineUserId(account), offline: true };
  try {
    const refreshed = await accounts.refresh();
    saveOfflineAccounts(refreshed);
    return { userId: accounts.userIdFor(account), offline: false };
  } catch (err) {
    if (isNetworkFailure(err)) {
      return { userId: resolveOfflineUserId(account), offline: true };
    }
    throw err;
  }
}

async function throwApiError(res: Response, userId: UserId | null): Promise<never> {
  const apiErr = await parseErrorResponse(res);
  if (res.status === 401 && apiErr.code === "ACCOUNT_NOT_SIGNED_IN" && userId !== null) {
    lockUser(userId);
  }
  throw apiErr;
}

async function executeWithRetry<T>(
  opts: ApiClientOptions,
  params: {
    account: number;
    userId: UserId | null;
    run: (account: number, userId: UserId | null) => Promise<Response>;
    onSuccess: (res: Response, userId: UserId | null) => Promise<T>;
  },
): Promise<T> {
  const res = await params.run(params.account, params.userId);
  if (res.ok) return params.onSuccess(res, params.userId);
  const apiErr = await parseErrorResponse(res);
  if (res.status === 401 && apiErr.code === "ACCOUNT_NOT_SIGNED_IN" && params.userId !== null) {
    lockUser(params.userId);
    throw apiErr;
  }
  if (res.status === 409 && apiErr.code === "ACCOUNT_MISMATCH" && params.userId !== null) {
    saveOfflineAccounts(await opts.accounts.refresh());
    const movedTo = opts.accounts.indexFor(params.userId);
    if (movedTo === null) {
      opts.onAccountLost?.(params.userId);
      throw apiErr;
    }
    opts.onAccountMoved?.(params.account, movedTo);
    const retryRes = await params.run(movedTo, params.userId);
    if (retryRes.ok) return params.onSuccess(retryRes, params.userId);
    return throwApiError(retryRes, params.userId);
  }
  throw apiErr;
}

async function readFromCacheOrThrow<T>(
  ctx: { cache: ReadCache | null; userId: UserId | null },
  req: { path: string; schema: ResponseSchema<T> },
  networkMessage: string,
): Promise<T> {
  if (ctx.cache === null) throw new ApiError("NETWORK", networkMessage, { status: 0 });
  const cached =
    ctx.userId !== null ? await ctx.cache.get({ userId: ctx.userId, path: req.path }) : undefined;
  if (cached !== undefined) return req.schema.parse(cached);
  throw new OfflineError(OFFLINE_NOT_CACHED);
}

async function performGet<T>(
  ctx: { opts: ApiClientOptions; getCache: () => ReadCache | null },
  req: { path: string; schema: ResponseSchema<T>; account: number; userId?: UserId },
): Promise<T> {
  let userId: UserId | null = null;
  try {
    const resolved = await resolvePinnedUser(ctx.opts.accounts, req.account, req.userId);
    userId = resolved.userId;
    if (resolved.offline || isNavigatorOffline()) {
      return await readFromCacheOrThrow({ cache: ctx.getCache(), userId }, req, "Offline");
    }
    return await executeWithRetry(ctx.opts, {
      account: req.account,
      userId,
      run: (acct, uid) =>
        ctx.opts.fetch(req.path, {
          method: "GET",
          credentials: "same-origin",
          headers: buildHeaders({ account: acct, userId: uid, hasBody: false }),
        }),
      onSuccess: async (res, uid) => {
        const raw: unknown = await res.json();
        const parsed = req.schema.parse(raw);
        const cache = ctx.getCache();
        if (cache !== null && uid !== null) await cache.put({ userId: uid, path: req.path }, raw);
        return parsed;
      },
    });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
      const cache = ctx.getCache();
      if (cache?.drop !== undefined && userId !== null) await cache.drop({ userId, path: req.path });
      throw err;
    }
    if (!(err instanceof TypeError)) throw err;
    return readFromCacheOrThrow({ cache: ctx.getCache(), userId }, req, err.message);
  }
}

async function performDownload(opts: ApiClientOptions, req: { path: string; account: number; userId: UserId }): Promise<Blob> {
  try {
    return await executeWithRetry(opts, {
      account: req.account,
      userId: req.userId,
      run: (acct, uid) =>
        opts.fetch(req.path, {
          method: "GET",
          credentials: "same-origin",
          headers: buildHeaders({ account: acct, userId: uid, hasBody: false }),
        }),
      onSuccess: (res) => res.blob(),
    });
  } catch (err) {
    if (err instanceof TypeError) throw new ApiError("NETWORK", err.message, { status: 0 });
    throw err;
  }
}

async function performSend<T>(
  opts: ApiClientOptions,
  req: {
    method: HttpMethod;
    path: string;
    body: unknown;
    schema: ResponseSchema<T>;
    callOpts: SendOptions;
  },
): Promise<T> {
  try {
    return await executeWithRetry(opts, {
      account: req.callOpts.account,
      userId: req.callOpts.userId,
      run: (acct, uid) =>
        opts.fetch(req.path, {
          method: req.method,
          credentials: "same-origin",
          headers: buildHeaders({
            account: acct,
            userId: uid,
            clientMutationId: req.callOpts.clientMutationId,
            ifMatch: req.callOpts.ifMatch,
            // The server requires application/json on every non-GET; a bodiless call sends `{}`.
            hasBody: true,
          }),
          body: JSON.stringify(req.body ?? {}),
          ...(req.callOpts.keepalive === true ? { keepalive: true } : {}),
        }),
      onSuccess: async (res) => {
        if (res.status === 204) {
          return req.schema.parse(undefined);
        }
        const raw: unknown = await res.json();
        return req.schema.parse(raw);
      },
    });
  } catch (err) {
    if (err instanceof TypeError) {
      throw new ApiError("NETWORK", err.message, { status: 0 });
    }
    throw err;
  }
}

async function performUnpinned<T>(
  opts: ApiClientOptions,
  req: { method: "GET" | HttpMethod; path: string; body?: unknown; schema: ResponseSchema<T> },
): Promise<T> {
  const hasBody = req.method !== "GET";
  try {
    const res = await opts.fetch(req.path, {
      method: req.method,
      credentials: "same-origin",
      headers: buildHeaders({ account: null, userId: null, hasBody }),
      ...(hasBody ? { body: JSON.stringify(req.body ?? {}) } : {}),
    });
    if (!res.ok) throw await parseErrorResponse(res);
    if (res.status === 204) return req.schema.parse(undefined);
    return req.schema.parse(await res.json());
  } catch (err) {
    if (err instanceof TypeError) throw new ApiError("NETWORK", err.message, { status: 0 });
    throw err;
  }
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const opts: ApiClientOptions = { ...options, fetch: reportingFetch(options.fetch) };
  let readCache: ReadCache | null = null;
  const getCache = () => readCache;

  return {
    get: (path, schema, callOpts) =>
      performGet(
        { opts, getCache: callOpts.fresh === true ? () => null : getCache },
        { path, schema, account: callOpts.account, ...(callOpts.userId === undefined ? {} : { userId: callOpts.userId }) },
      ),
    download: (path, callOpts) => performDownload(opts, { path, account: callOpts.account, userId: callOpts.userId }),
    getUnpinned: (path, schema) => performUnpinned(opts, { method: "GET", path, schema }),
    // eslint-disable-next-line max-params -- mirrors send(method, path, body, schema)
    sendUnpinned: (method, path, body, schema) => performUnpinned(opts, { method, path, body, schema }),
    // eslint-disable-next-line max-params -- send(method, path, body, schema, opts)
    send: (method, path, body, schema, callOpts) =>
      performSend(opts, { method, path, body, schema, callOpts }),
    setReadCache: (cache) => {
      readCache = cache;
    },
  };
}
