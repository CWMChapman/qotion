// While the server is down, every view that mounts would fire its own GET, and the browser logs each failed
// one. Only one GET at a time goes out as a probe, at most once per window; the rest fail at once (and read the
// cache). The "down" mark survives a reload, so a reload against a dead server probes first too.
import { isServerDown, subscribeReachable, isServerReachable } from "../offline/connectivity.ts";

export const PROBE_EVERY_MS = 3_000;
/** A probe that hangs must not hold other requests for ever. */
const PROBE_WAIT_MS = 5_000;
const KEY = "tn:v1:http-down";

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

let remembered = storage()?.getItem(KEY) === "1";
let failedAt = Number.NEGATIVE_INFINITY;
let probe: Promise<void> | null = null;

function forget(): void {
  remembered = false;
  failedAt = Number.NEGATIVE_INFINITY;
  storage()?.removeItem(KEY);
}

/** Test hook: drops the "down" mark, the last failure time and any probe in flight. */
export function resetProbeGate(): void {
  forget();
  probe = null;
}

subscribeReachable(() => {
  if (isServerReachable()) forget();
});

export function probeSucceeded(): void {
  if (remembered || failedAt !== Number.NEGATIVE_INFINITY) forget();
}

export function probeFailed(): void {
  failedAt = Date.now();
  if (remembered || !isServerDown()) return;
  remembered = true;
  storage()?.setItem(KEY, "1");
}

const down = (): boolean => remembered || isServerDown();

function settledWithin(pending: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, PROBE_WAIT_MS);
    void pending.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Runs a GET, or answers `skipped()` without touching the network while the last probe is still fresh. */
export async function gatedGet<T>(run: () => Promise<T>, skipped: () => T): Promise<T> {
  if (!down()) return run();
  if (probe !== null) {
    await settledWithin(probe);
    if (!down()) return run();
    // Still hanging: the waiters must not all become probes of their own.
    if (probe !== null) return skipped();
  }
  if (Date.now() - failedAt < PROBE_EVERY_MS) return skipped();
  const request = run();
  const done: Promise<void> = request.then(
    () => undefined,
    () => undefined,
  );
  probe = done;
  void done.then(() => {
    if (probe === done) probe = null;
  });
  return request;
}
