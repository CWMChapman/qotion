import { randomInt } from "node:crypto";
import { closeSocket, recheckEntries, SESSION_INVALID, type EnforceDeps } from "./enforce.ts";
import type { CollabDeps } from "./types.ts";

export const REVALIDATE_INTERVAL_MS = 60_000;
export const REVALIDATE_JITTER_MS = 10_000;

export type RevalidateDeps = EnforceDeps & Pick<CollabDeps, "auth">;

/**
 * One pass: batch-checks every open socket's session, closes the dead ones, then re-evaluates page access for
 * every remaining (connection, page). Revocation therefore never depends on a hook having fired.
 */
export async function revalidateOnce(deps: RevalidateDeps): Promise<void> {
  const sockets = deps.registry.sockets();
  if (sockets.length === 0) return;
  const valid = await deps.auth.validSessionIds([...new Set(sockets.map((s) => s.sessionId))]);
  for (const info of sockets) {
    if (!valid.has(info.sessionId)) closeSocket(deps.registry, info, SESSION_INVALID);
  }
  await recheckEntries(
    deps,
    deps.registry.entries().filter((e) => valid.has(e.sessionId)),
  );
}

export type Revalidator = { stop(): void };

/** `schedule(fn, ms)` runs `fn` once after `ms` and returns its cancel. */
export type Scheduler = (fn: () => void, ms: number) => () => void;

const timerScheduler: Scheduler = (fn, ms) => {
  const timer = setTimeout(fn, ms);
  timer.unref();
  return () => clearTimeout(timer);
};

/** One timer per process: re-armed after each pass finishes, so a slow pass never overlaps the next. */
export function startRevalidation(
  run: () => Promise<void>,
  onError: (err: unknown) => void,
  schedule: Scheduler = timerScheduler,
): Revalidator {
  let stopped = false;
  let cancel: (() => void) | undefined;
  const arm = (): void => {
    const delay = REVALIDATE_INTERVAL_MS + randomInt(-REVALIDATE_JITTER_MS, REVALIDATE_JITTER_MS + 1);
    cancel = schedule(() => {
      run()
        .catch(onError)
        .finally(() => {
          if (!stopped) arm();
        });
    }, delay);
  };
  arm();
  return {
    stop() {
      stopped = true;
      cancel?.();
    },
  };
}
