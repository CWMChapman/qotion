import { type CommentBody, type CommentId, CommentEvent, type HealAnchorItem, type ThreadId } from "@tn/core/contracts";
import { type CommentsApi, commentsApi } from "./api.ts";
import { type Internals, clearTimer, initialState, refresh, setState } from "./core.ts";
import {
  type NewThread,
  createThreadWrite,
  editWrite,
  healAnchorsWrite,
  removeWrite,
  replyWrite,
  resolveWrite,
} from "./writes.ts";
import type { CommentsContext, CommentsState } from "./types.ts";
import { randomUuid } from "../../common/id/randomUuid.ts";

export type { CommentsContext, CommentsError, CommentsState, CreateThreadInput, InlineAnchor, InlineThread } from "./types.ts";

export const MENTION_DEBOUNCE_MS = 150;
const MENTION_QUERY_MAX = 64;

export interface CommentsStore {
  getState(): CommentsState;
  subscribe(listener: () => void): () => void;
  actions: {
    load(ctx: CommentsContext): Promise<void>;
    refresh(): Promise<void>;
    /** The three posting writes resolve `false` when the text was not saved. */
    createThread(input: NewThread): Promise<boolean>;
    reply(threadId: ThreadId, body: CommentBody): Promise<boolean>;
    edit(commentId: CommentId, body: CommentBody): Promise<boolean>;
    remove(commentId: CommentId): Promise<void>;
    resolve(threadId: ThreadId, resolved: boolean): Promise<void>;
    /** Sends new positions for range threads whose text moved, skipping ones the server refused. */
    healAnchors(heals: readonly HealAnchorItem[]): Promise<void>;
    /** The doc changed, so refused threads may be tried again. */
    clearHealRefusals(): void;
    suggest(q: string): void;
    /** A `/ws` event, unknown until parsed. Comment events on the open page refetch unless they echo our own write. */
    handleEvent(event: unknown): void;
    handleReset(): void;
    clearError(): void;
  };
}

export interface CommentsStoreOptions {
  api?: CommentsApi;
  debounceMs?: number;
  newId?: () => string;
  now?: () => Date;
  isOnline?: () => boolean;
}

async function suggestNow(internals: Internals, ctx: CommentsContext, q: string): Promise<void> {
  const seq = ++internals.suggestSeq;
  try {
    const res = await internals.api.mentionable(ctx, ctx.pageId, q);
    if (seq !== internals.suggestSeq) return;
    const names = { ...internals.state.names };
    for (const user of res.users) names[user.id] = user.name;
    setState(internals, { mentionable: res.users, names });
  } catch {
    if (seq === internals.suggestSeq) setState(internals, { mentionable: [] });
  }
}

function suggestAction(internals: Internals, q: string): void {
  clearTimer(internals);
  const query = q.trim().slice(0, MENTION_QUERY_MAX);
  if (query === "") {
    // The lookup needs one character. Drop the last list and any answer still on its way.
    internals.suggestSeq += 1;
    setState(internals, { mentionable: [] });
    return;
  }
  internals.timer = setTimeout(() => {
    internals.timer = undefined;
    const ctx = internals.ctx;
    if (ctx !== null) void suggestNow(internals, ctx, query);
  }, internals.debounceMs);
}

/** Writes need a loaded page; each one is a no-op before `load`. */
type WriteActions = "createThread" | "reply" | "edit" | "remove" | "resolve" | "healAnchors";

function writeActions(internals: Internals): Pick<CommentsStore["actions"], WriteActions> {
  return {
    healAnchors: async (heals) => {
      if (internals.ctx !== null) await healAnchorsWrite(internals, internals.ctx, heals);
    },
    createThread: async (input) => internals.ctx !== null && createThreadWrite(internals, internals.ctx, input),
    reply: async (threadId, body) => internals.ctx !== null && replyWrite(internals, internals.ctx, { threadId, body }),
    edit: async (commentId, body) => internals.ctx !== null && editWrite(internals, internals.ctx, { commentId, body }),
    remove: async (commentId) => {
      if (internals.ctx !== null) await removeWrite(internals, internals.ctx, commentId);
    },
    resolve: async (threadId, resolved) => {
      if (internals.ctx !== null) await resolveWrite(internals, internals.ctx, { threadId, resolved });
    },
  };
}

function buildActions(internals: Internals): CommentsStore["actions"] {
  return {
    ...writeActions(internals),
    load: async (ctx) => {
      internals.ctx = ctx;
      if (internals.state.pageId !== ctx.pageId) {
        setState(internals, { pageId: ctx.pageId, threads: [], mentionable: [], error: null, healRefused: new Set() });
      }
      await refresh(internals);
    },
    refresh: () => refresh(internals),
    suggest: (q) => suggestAction(internals, q),
    handleEvent: (event) => {
      const parsed = CommentEvent.safeParse(event);
      if (!parsed.success || parsed.data.pageId !== internals.state.pageId) return;
      const cmid = parsed.data.clientMutationId;
      if (cmid !== undefined && internals.ownMutations.has(cmid)) return;
      void refresh(internals);
    },
    handleReset: () => {
      void refresh(internals);
    },
    clearHealRefusals: () => {
      if (internals.state.healRefused.size > 0) setState(internals, { healRefused: new Set() });
    },
    clearError: () => setState(internals, { error: null }),
  };
}

export function createCommentsStore(opts: CommentsStoreOptions = {}): CommentsStore {
  const internals: Internals = {
    api: opts.api ?? commentsApi,
    debounceMs: opts.debounceMs ?? MENTION_DEBOUNCE_MS,
    newId: opts.newId ?? (() => randomUuid()),
    now: opts.now ?? (() => new Date()),
    isOnline: opts.isOnline ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false)),
    listeners: new Set<() => void>(),
    state: initialState(),
    ctx: null,
    loadSeq: 0,
    suggestSeq: 0,
    timer: undefined,
    ownMutations: new Set<string>(),
  };
  return {
    getState: () => internals.state,
    subscribe(listener) {
      internals.listeners.add(listener);
      return () => {
        internals.listeners.delete(listener);
      };
    },
    actions: buildActions(internals),
  };
}
