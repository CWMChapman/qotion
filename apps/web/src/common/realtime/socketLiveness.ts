// Dead-link detection for /ws: a half-open socket (laptop sleep, lost route) never reports a close by itself.
import { PONG_TIMEOUT_MS } from "./socketWire.ts";
import type { SocketTimer } from "./socketTypes.ts";

export interface Liveness {
  /** Any frame, pong included, proves the link. */
  frameSeen(): void;
  /** Starts the reply deadline, unless one is already running. */
  pingSent(): void;
  /** Milliseconds since the last frame (or since the last `stop`/creation). */
  silentFor(): number;
  stop(): void;
}

export interface LivenessOptions {
  timer: SocketTimer;
  now: () => number;
  onDead: () => void;
}

export function createLiveness({ timer, now, onDead }: LivenessOptions): Liveness {
  let lastFrame = now();
  let deadline: ReturnType<typeof setTimeout> | null = null;

  function disarm(): void {
    if (deadline === null) return;
    globalThis.clearTimeout(deadline);
    deadline = null;
  }

  return {
    frameSeen() {
      lastFrame = now();
      disarm();
    },
    pingSent() {
      if (deadline !== null) return;
      deadline = timer(() => {
        deadline = null;
        onDead();
      }, PONG_TIMEOUT_MS);
    },
    silentFor: () => now() - lastFrame,
    stop() {
      disarm();
      lastFrame = now();
    },
  };
}

/** Calls back when the browser says the network or the tab is back. Returns the unsubscribe. */
export function listenForWake(onOnline: () => void, onVisible: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const view = window;
  const doc = document;
  const visibility = (): void => {
    if (doc.visibilityState === "visible") onVisible();
  };
  view.addEventListener("online", onOnline);
  doc.addEventListener("visibilitychange", visibility);
  return () => {
    view.removeEventListener("online", onOnline);
    doc.removeEventListener("visibilitychange", visibility);
  };
}
