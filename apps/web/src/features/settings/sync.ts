import type { ThemePrefs } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import type { ThemeStore } from "../../common/theme/index.ts";
import { memoryPending, type PendingThemeStore } from "./pending.ts";

/** Server answer for GET/PUT /api/v1/me/prefs: the theme plus its optimistic-concurrency version. */
export interface ServerPrefs {
  theme: ThemePrefs;
  version: number;
}

export type ThemeSyncTheme = Pick<ThemeStore, "get" | "set" | "subscribe">;

export interface ThemeSyncDeps {
  theme: ThemeSyncTheme;
  load(): Promise<ServerPrefs>;
  save(theme: ThemePrefs, version: number): Promise<ServerPrefs>;
  /** Where an unsynced change waits; defaults to memory (lost on reload). */
  pending?: PendingThemeStore;
  now?: () => string;
}

export interface ThemeSync {
  /** Loads the server theme and applies it; resolves once applied (or once the load failed and the boot cache stays). */
  start(): Promise<void>;
  stop(): void;
  /** Takes over a look another tab chose, without saving it from here. */
  adopt(look: ThemePrefs): void;
  /** Tries to send a queued change again (e.g. once back online). */
  retry(): void;
  /** Resolves when every save queued so far has settled. */
  flush(): Promise<void>;
}

type Look = Pick<ThemePrefs, "mode" | "accent" | "level">;

function lookOf(theme: ThemePrefs): Look {
  return { mode: theme.mode, accent: theme.accent, level: theme.level };
}

function sameLook(a: Look, b: Look): boolean {
  return a.mode === b.mode && a.accent === b.accent && a.level === b.level;
}

/** The fields of `next` that differ from `prev`. */
function changedFields(prev: Look, next: Look): Partial<Look> {
  return {
    ...(prev.mode === next.mode ? {} : { mode: next.mode }),
    ...(prev.accent === next.accent ? {} : { accent: next.accent }),
    ...(prev.level === next.level ? {} : { level: next.level }),
  };
}

interface Session {
  deps: ThemeSyncDeps;
  pending: PendingThemeStore;
  version: number;
  serverLook: Look | null;
  /** The look the local store held last, to tell which fields a change touched. */
  lastLook: Look;
  applying: boolean;
  stopped: boolean;
}

function applyLook(session: Session, look: Look): void {
  session.applying = true;
  session.deps.theme.set(look);
  session.applying = false;
}

function remember(session: Session, prefs: ServerPrefs): void {
  session.version = prefs.version;
  session.serverLook = lookOf(prefs.theme);
}

/** Loads the server look and rebases the unsynced change on it; false keeps whatever the store holds. */
async function reload(session: Session): Promise<boolean> {
  try {
    const prefs = await session.deps.load();
    if (session.stopped) return false;
    remember(session, prefs);
    applyLook(session, { ...lookOf(prefs.theme), ...session.pending.read()?.patch });
    return true;
  } catch {
    return false;
  }
}

/** Drops the queued change unless the user changed the theme again while it was being sent. */
function settle(session: Session, sent: string): void {
  if (JSON.stringify(session.pending.read()) === sent) session.pending.write(null);
}

/** Saves the local look if it differs from the server's; resolves "stale" when the version was outdated. */
async function send(session: Session): Promise<"stale" | "done"> {
  const queued = session.pending.read();
  const server = session.serverLook;
  if (queued === null || server === null) return "done";
  const sent = JSON.stringify(queued);
  const local = session.deps.theme.get();
  try {
    if (!sameLook(lookOf(local), server)) remember(session, await session.deps.save(local, session.version));
    if (!session.stopped) settle(session, sent);
    return "done";
  } catch (err) {
    // Offline and transient failures keep the change queued.
    return err instanceof ApiError && err.code === "STALE_VERSION" ? "stale" : "done";
  }
}

/** Sends the queued change; a stale version is rebased on the fresh server look and retried once. */
async function push(session: Session): Promise<void> {
  if (session.stopped || session.pending.read() === null) return;
  if (session.serverLook === null && !(await reload(session))) return;
  if ((await send(session)) === "stale" && !session.stopped && (await reload(session))) await send(session);
}

/** Queues a local change; returns false when there is nothing to send (our own apply, or no change). */
function record(session: Session): boolean {
  const look = lookOf(session.deps.theme.get());
  const change = changedFields(session.lastLook, look);
  session.lastLook = look;
  if (session.applying || session.stopped || Object.keys(change).length === 0) return false;
  const now = session.deps.now ?? (() => new Date().toISOString());
  session.pending.write({ at: now(), patch: { ...session.pending.read()?.patch, ...change } });
  return true;
}

/**
 * Keeps the local theme store in step with the server copy of the user's theme. A change applies locally
 * at once and waits in `pending` until the server has it; saves run one at a time.
 */
export function createThemeSync(deps: ThemeSyncDeps): ThemeSync {
  const session: Session = {
    deps,
    pending: deps.pending ?? memoryPending(),
    version: 0,
    serverLook: null,
    lastLook: lookOf(deps.theme.get()),
    applying: false,
    stopped: false,
  };
  let unsubscribe: (() => void) | null = null;
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): Promise<void> => (queue = queue.then(task));

  return {
    start(): Promise<void> {
      session.stopped = false;
      session.lastLook = lookOf(deps.theme.get());
      unsubscribe = deps.theme.subscribe(() => {
        if (record(session)) void enqueue(() => push(session));
      });
      return enqueue(async () => {
        await reload(session);
        await push(session);
      });
    },
    stop(): void {
      session.stopped = true;
      unsubscribe?.();
      unsubscribe = null;
    },
    adopt(theme): void {
      if (!sameLook(lookOf(theme), lookOf(deps.theme.get()))) applyLook(session, lookOf(theme));
    },
    retry(): void {
      void enqueue(() => push(session));
    },
    async flush(): Promise<void> {
      await queue;
    },
  };
}
