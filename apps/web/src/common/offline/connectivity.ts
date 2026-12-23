// "Can the server be reached", fed by the sockets and the API client. `navigator.onLine` cannot tell: it stays true
// while the server refuses connections, answers 502, or only WebSockets drop.

export type ReachabilitySource = "ws" | "collab" | "http";

/** How long a source may keep failing before the server counts as unreachable. */
export const UNREACHABLE_AFTER_MS = 8_000;
/** More consecutive failures than this count at once. */
const MAX_ATTEMPTS = 2;

interface Failure {
  attempts: number;
  expired: boolean;
  timer: ReturnType<typeof setTimeout>;
}

const failures = new Map<ReachabilitySource, Failure>();
const listeners = new Set<() => void>();
let reachable = true;

function update(): void {
  const next = ![...failures.values()].some((f) => f.expired || f.attempts > MAX_ATTEMPTS);
  if (next === reachable) return;
  reachable = next;
  for (const listener of [...listeners]) listener();
}

function graceTimer(source: ReachabilitySource): ReturnType<typeof setTimeout> {
  return setTimeout(() => {
    const failure = failures.get(source);
    if (failure === undefined) return;
    failure.expired = true;
    update();
  }, UNREACHABLE_AFTER_MS);
}

/** Drops what is known about a source that has gone away (closed socket, destroyed provider). */
export function forgetSource(source: ReachabilitySource): void {
  clearTimeout(failures.get(source)?.timer);
  failures.delete(source);
  update();
}

/**
 * A working socket proves the whole server is reachable. A working HTTP request does not clear a socket failure:
 * a WebSocket-only drop must stay visible.
 */
export function reportReachable(source: ReachabilitySource): void {
  if (source === "http") return forgetSource(source);
  for (const failure of failures.values()) clearTimeout(failure.timer);
  failures.clear();
  update();
}

export function reportUnreachable(source: ReachabilitySource): void {
  const failure = failures.get(source);
  if (failure === undefined) failures.set(source, { attempts: 1, expired: false, timer: graceTimer(source) });
  else failure.attempts += 1;
  update();
}

/** The HTTP API keeps failing and so does a socket: the server itself is down, not one request or one path. */
export function isServerDown(): boolean {
  const http = failures.get("http");
  return http !== undefined && failures.size > 1 && (http.expired || http.attempts > MAX_ATTEMPTS);
}

/** Some source failed and has not succeeded since, even if the server does not count as unreachable yet. */
export function hasRecentFailure(): boolean {
  return failures.size > 0;
}

export function isServerReachable(): boolean {
  return reachable;
}

export function subscribeReachable(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The browser is back online: what failed while it was offline gets a new grace period. */
function restartGrace(): void {
  for (const [source, failure] of failures) {
    clearTimeout(failure.timer);
    failures.set(source, { attempts: 0, expired: false, timer: graceTimer(source) });
  }
  update();
}

globalThis.addEventListener?.("online", restartGrace);

export function resetConnectivity(): void {
  for (const failure of failures.values()) clearTimeout(failure.timer);
  failures.clear();
  update();
}
