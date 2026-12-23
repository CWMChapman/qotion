import type { UserId } from "@tn/core/contracts";
import { z } from "zod";
import type { ApiClient, SendOptions } from "../api/client.ts";
import { ApiError } from "../api/errors.ts";
import { activateUser, registerUserResource, UserWipedError } from "./db.ts";
import { isOfflineError } from "./errors.ts";
import { onRequeued, recordFailed, rowTitle } from "./failed.ts";
import { withUserLock } from "./lock.ts";
import { list as defaultList, onQueued, rebasedBase, rebaseTitles, remove as defaultRemove, type OutboxEntry } from "./outbox.ts";
import { noteOverwrote, seedFromStorage } from "./pending.ts";

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
/** Unlisted failures (413, 415, 422, a malformed reply, ...) are retried this many times in a row, then parked as failed. */
const MAX_UNKNOWN_ATTEMPTS = 5;
const PERMANENT_CLIENT_STATUSES = new Set([400, 403, 404, 409]);
/** Rate limits, timeouts and an expired session heal on their own: retried forever at the capped backoff. */
const TRANSIENT_CLIENT_STATUSES = new Set([401, 408, 425, 429]);

const ReplayResponse = z.looseObject({
  overwrote: z.array(z.unknown()).optional(),
  /** The page's version after the write: top-level for a row patch, on `page` for a rename. */
  version: z.number().int().optional(),
  page: z.looseObject({ version: z.number().int().optional() }).optional(),
});

export interface OutboxFlusher {
  flushNow(): Promise<void>;
  stop(): void;
}

export interface StartOutboxFlusherOptions {
  client: Pick<ApiClient, "send">;
  userIds: readonly UserId[];
  list?: typeof defaultList;
  remove?: typeof defaultRemove;
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof globalThis.setTimeout>;
  clearTimeout?: (id: ReturnType<typeof globalThis.setTimeout>) => void;
  now?: () => string;
}

interface UserFlushState {
  stopped: boolean;
  /** A run is draining the queue; it schedules its own retry. */
  flushing?: boolean;
  backoffMs: number;
  /** Consecutive unlisted failures of the head item (by `seq`); reset on any other outcome. */
  unknown: { seq: number; attempts: number } | null;
  timer: ReturnType<typeof globalThis.setTimeout> | null;
  unregister: () => void;
}

interface FlushDeps {
  client: Pick<ApiClient, "send">;
  list: typeof defaultList;
  remove: typeof defaultRemove;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof globalThis.setTimeout>;
  clearTimeout: (id: ReturnType<typeof globalThis.setTimeout>) => void;
  now: () => string;
}

function isRetryableFailure(err: unknown): boolean {
  if (err instanceof TypeError || isOfflineError(err)) return true;
  return (
    err instanceof ApiError &&
    (err.status >= 500 || err.status === 0 || err.code === "NETWORK" || TRANSIENT_CLIENT_STATUSES.has(err.status))
  );
}

function sendOptionsFor(entry: OutboxEntry): SendOptions {
  const { item } = entry;
  // An earlier replay in this run may have moved the page since the snapshot was read.
  const baseVersion = rebasedBase(item);
  return {
    account: item.accountIndex,
    userId: item.userId,
    clientMutationId: item.clientMutationId,
    ...(baseVersion === null ? {} : { ifMatch: baseVersion }),
  };
}

type ItemOutcome = "continue" | "stop" | "retry";

function classifyReplayError(err: unknown): "stop" | "permanent" | "retry" | "unknown" {
  if (err instanceof ApiError) {
    if (err.status === 409 && err.code === "ACCOUNT_MISMATCH") return "stop";
    if (err.status === 401 && err.code === "ACCOUNT_NOT_SIGNED_IN") return "stop";
    if (PERMANENT_CLIENT_STATUSES.has(err.status)) return "permanent";
  }
  return isRetryableFailure(err) ? "retry" : "unknown";
}

/** Counts consecutive unlisted failures of the head item. */
function countUnknownFailure(state: UserFlushState, seq: number): number {
  const attempts = (state.unknown?.seq === seq ? state.unknown.attempts : 0) + 1;
  state.unknown = { seq, attempts };
  return attempts;
}

/** Our own write must not make our queued rename of the same page look stale. */
async function adoptVersion({ userId, path }: OutboxEntry["item"], res: z.infer<typeof ReplayResponse>): Promise<void> {
  const version = res.version ?? res.page?.version;
  if (version !== undefined) await rebaseTitles(userId, path, version);
}

async function replayEntry(entry: OutboxEntry, state: UserFlushState, deps: FlushDeps): Promise<ItemOutcome> {
  const { item } = entry;
  const park = async (code: string): Promise<ItemOutcome> => {
    // Read only here: it scans every cached response, which a write that goes through must not pay for.
    const title = await rowTitle(item);
    // Recorded before the queued item goes: a crash in between repeats the edit instead of losing it.
    await recordFailed({ ...item, code, at: deps.now(), ...(title === undefined ? {} : { title }) });
    await deps.remove(item.userId, entry.seq);
    return "continue";
  };
  try {
    const res = await deps.client.send(item.method, item.path, item.body, ReplayResponse, sendOptionsFor(entry));
    await adoptVersion(item, res);
    await deps.remove(item.userId, entry.seq);
    if (res.overwrote !== undefined && res.overwrote.length > 0) noteOverwrote();
    return "continue";
  } catch (err) {
    if (err instanceof UserWipedError) return "stop";
    const kind = classifyReplayError(err);
    if (kind === "stop") return "stop";
    if (kind === "retry") return "retry";
    if (kind === "permanent" && err instanceof ApiError) return park(err.code);
    // Unlisted: retry with backoff, but a head item that keeps failing is parked so the queue behind it moves on.
    if (countUnknownFailure(state, entry.seq) >= MAX_UNKNOWN_ATTEMPTS) {
      return park(err instanceof ApiError ? err.code : "UNKNOWN");
    }
    return "retry";
  }
}

function clearTimer(state: UserFlushState, clear: FlushDeps["clearTimeout"]): void {
  if (state.timer !== null) {
    clear(state.timer);
    state.timer = null;
  }
}

function scheduleRetry(userId: UserId, state: UserFlushState, deps: FlushDeps): void {
  if (state.stopped) return;
  clearTimer(state, deps.clearTimeout);
  const delay = state.backoffMs;
  state.backoffMs = Math.min(state.backoffMs * 2, MAX_BACKOFF_MS);
  state.timer = deps.setTimeout(() => {
    state.timer = null;
    void flushUser(userId, state, deps);
  }, delay);
}

/** Never rejects: a failure outside the replay itself (storage error, wipe) retries with backoff or stops. */
async function flushUser(userId: UserId, state: UserFlushState, deps: FlushDeps): Promise<void> {
  if (state.stopped) return;
  try {
    await withUserLock(userId, async () => {
      if (state.stopped) return;
      state.flushing = true;
      const entries = await deps.list(userId);
      for (const entry of entries) {
        if (state.stopped) return;
        const outcome = await replayEntry(entry, state, deps);
        if (outcome === "continue") {
          state.backoffMs = INITIAL_BACKOFF_MS;
          state.unknown = null;
          continue;
        }
        if (outcome === "retry") scheduleRetry(userId, state, deps);
        return;
      }
    });
  } catch (err) {
    if (err instanceof UserWipedError) return;
    console.error("outbox flush failed", err);
    scheduleRetry(userId, state, deps);
  } finally {
    state.flushing = false;
  }
}

/** Starts a per-user FIFO outbox flusher with backoff, lock, online listener, and wipe registration. */
export function startOutboxFlusher(opts: StartOutboxFlusherOptions): OutboxFlusher {
  const deps: FlushDeps = {
    client: opts.client,
    list: opts.list ?? defaultList,
    remove: opts.remove ?? defaultRemove,
    setTimeout: opts.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms)),
    clearTimeout: opts.clearTimeout ?? ((id) => globalThis.clearTimeout(id)),
    now: opts.now ?? (() => new Date().toISOString()),
  };
  const states = new Map<UserId, UserFlushState>();

  const stopUser = (userId: UserId): void => {
    const state = states.get(userId);
    if (state === undefined || state.stopped) return;
    state.stopped = true;
    clearTimer(state, deps.clearTimeout);
    state.unregister();
  };

  for (const userId of opts.userIds) {
    activateUser(userId);
    const state: UserFlushState = { stopped: false, backoffMs: INITIAL_BACKOFF_MS, unknown: null, timer: null, unregister: () => {} };
    state.unregister = registerUserResource(userId, () => stopUser(userId));
    states.set(userId, state);
    void seedFromStorage(userId);
  }

  const stopRequeued = onRequeued((userId) => {
    const state = states.get(userId);
    if (state === undefined) return;
    state.backoffMs = INITIAL_BACKOFF_MS;
    void flushUser(userId, state, deps);
  });

  // Queued while the browser is online (a 502): retry with backoff. Offline, the "online" event flushes instead.
  const stopQueued = onQueued((userId) => {
    const state = states.get(userId);
    // A timer already waiting covers this write too, and must not be pushed back by each new edit.
    // A write queued during a run is covered by that run too, so the delay doubles once per attempt.
    if (state === undefined || state.timer !== null || state.flushing || globalThis.navigator?.onLine === false) return;
    scheduleRetry(userId, state, deps);
  });

  const flushNow = async (): Promise<void> => {
    await Promise.all([...states.entries()].map(([userId, state]) => flushUser(userId, state, deps)));
  };

  const onOnline = (): void => {
    for (const state of states.values()) state.backoffMs = INITIAL_BACKOFF_MS;
    void flushNow();
  };
  const hasEvents = typeof globalThis.addEventListener === "function" && typeof globalThis.removeEventListener === "function";
  if (hasEvents) globalThis.addEventListener("online", onOnline);

  return {
    flushNow,
    stop() {
      stopRequeued();
      stopQueued();
      if (hasEvents) globalThis.removeEventListener("online", onOnline);
      for (const userId of states.keys()) stopUser(userId);
    },
  };
}
