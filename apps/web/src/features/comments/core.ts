import type { Thread } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { isOfflineError } from "../../common/offline/errors.ts";
import type { CommentsApi } from "./api.ts";
import { inlineThreadsOf } from "./optimistic.ts";
import type { CommentsContext, CommentsError, CommentsState } from "./types.ts";

/** Everything the store's actions share. Plain data plus injected ports; no React. */
export interface Internals {
  api: CommentsApi;
  debounceMs: number;
  newId: () => string;
  now: () => Date;
  isOnline: () => boolean;
  listeners: Set<() => void>;
  state: CommentsState;
  ctx: CommentsContext | null;
  loadSeq: number;
  suggestSeq: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Client mutation ids this tab sent; their echoes are already applied locally. */
  ownMutations: Set<string>;
}

export function initialState(): CommentsState {
  return {
    pageId: null,
    threads: [],
    loading: false,
    error: null,
    names: {},
    mentionable: [],
    inlineThreads: [],
    healRefused: new Set(),
  };
}

function mergeAuthorNames(existing: Record<string, string>, threads: readonly Thread[]): Record<string, string> {
  let next: Record<string, string> | null = null;
  for (const thread of threads) {
    for (const comment of thread.comments) {
      const name = comment.author.name;
      if (typeof name === "string" && name !== "" && existing[comment.author.id] !== name) {
        next ??= { ...existing };
        next[comment.author.id] = name;
      }
    }
  }
  return next ?? existing;
}

export function setState(internals: Internals, patch: Partial<CommentsState>): void {
  const next = { ...internals.state, ...patch };
  internals.state =
    patch.threads === undefined
      ? next
      : {
          ...next,
          inlineThreads: inlineThreadsOf(next.threads),
          names: patch.names ?? mergeAuthorNames(next.names, next.threads),
        };
  for (const listener of internals.listeners) listener();
}

/** What failed: loading the list, posting typed text, saving an edit, or a delete / resolve. */
export type Failure = "load" | "post" | "edit" | "update";

const FAILURE_TEXT: Record<Failure, { offline: string; other: string }> = {
  load: { offline: "Comments need a connection", other: "Couldn't load comments. Try again." },
  post: { offline: "You're offline. Your comment is still in the box.", other: "Couldn't post the comment. Try again." },
  edit: { offline: "You're offline. Your edit wasn't saved.", other: "Couldn't save your edit. Try again." },
  update: { offline: "You're offline. Try again when you're back.", other: "Couldn't update the comment. Try again." },
};

/** Codes the user can act on. After ANCHOR_TEXT_GONE the composer may post the same text with no anchor. */
const CODE_TEXT: Partial<Record<string, string>> = {
  ANCHOR_TEXT_GONE: "The selected text was deleted. Post as a page comment?",
  ANCHOR_NOT_SYNCED: "Your latest edits are still syncing. Try again in a moment.",
};

function offlineError(failure: Failure): CommentsError {
  return { code: "OFFLINE", message: FAILURE_TEXT[failure].offline };
}

export function errorFrom(err: unknown, failure: Failure): CommentsError {
  if (isOfflineError(err)) return offlineError(failure);
  const code = err instanceof ApiError ? err.code : "ERROR";
  return { code, message: CODE_TEXT[code] ?? FAILURE_TEXT[failure].other };
}

export function nowIso(internals: Internals): string {
  return internals.now().toISOString();
}

export function clearTimer(internals: Internals): void {
  if (internals.timer !== undefined) {
    clearTimeout(internals.timer);
    internals.timer = undefined;
  }
}

export async function refresh(internals: Internals): Promise<void> {
  const ctx = internals.ctx;
  if (ctx === null) return;
  const seq = ++internals.loadSeq;
  setState(internals, { loading: true });
  try {
    const res = await internals.api.list(ctx);
    if (seq !== internals.loadSeq || ctx.pageId !== internals.state.pageId) return;
    setState(internals, { threads: res.threads, loading: false, error: null });
  } catch (err) {
    if (seq !== internals.loadSeq) return;
    setState(internals, { loading: false, error: errorFrom(err, "load") });
  }
}

/** Shared shape of every write: apply now, send, settle with the server copy; on error roll back and surface the code. */
export interface WriteStep<T> {
  failure: Exclude<Failure, "load">;
  apply(threads: readonly Thread[]): Thread[];
  rollback(threads: readonly Thread[]): Thread[];
  send(cmid: string): Promise<T>;
  settle(threads: readonly Thread[], result: T): Thread[];
}

/** Resolves `false` when nothing was saved; offline applies nothing. */
export async function optimistic<T>(internals: Internals, step: WriteStep<T>): Promise<boolean> {
  if (!internals.isOnline()) {
    setState(internals, { error: offlineError(step.failure) });
    return false;
  }
  const cmid = internals.newId();
  internals.ownMutations.add(cmid);
  setState(internals, { threads: step.apply(internals.state.threads), error: null });
  try {
    const result = await step.send(cmid);
    setState(internals, { threads: step.settle(internals.state.threads, result) });
    return true;
  } catch (err) {
    setState(internals, { threads: step.rollback(internals.state.threads), error: errorFrom(err, step.failure) });
    return false;
  }
}
