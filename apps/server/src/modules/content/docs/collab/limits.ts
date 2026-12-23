/** Largest inbound WebSocket frame (also the `maxPayload` the app registers `@fastify/websocket` with). */
export const MAX_PAYLOAD_BYTES = 1024 * 1024;
/** Per connection: inbound messages and bytes per one-second window. */
export const MAX_MESSAGES_PER_SECOND = 200;
export const MAX_BYTES_PER_SECOND = 2 * 1024 * 1024;
/** Stored doc size above which a page opens read-only (`too-large`). */
export const MAX_DOC_BYTES = 8 * 1024 * 1024;
/** Documents one socket may open. */
export const MAX_DOCS_PER_SOCKET = 20;

/** WebSocket close codes (4000-range is application-defined). */
export const CLOSE_SESSION_INVALID = 4401;
export const CLOSE_FORBIDDEN = 4403;
export const CLOSE_RATE_LIMITED = 4429;
export const CLOSE_TOO_BIG = 1009;
export const CLOSE_GOING_AWAY = 1001;
export const CLOSE_UNSUPPORTED = 1003;

const WINDOW_MS = 1000;

export type InboundBudget = {
  /** Records one inbound message of `bytes`; false when this window's message or byte budget is spent. */
  take(bytes: number): boolean;
};

/** Fixed one-second window over messages and bytes. `nowMs` is injected so tests pin it. */
export function createInboundBudget(nowMs: () => number): InboundBudget {
  let windowStart = nowMs();
  let messages = 0;
  let bytes = 0;
  return {
    take(size) {
      const now = nowMs();
      if (now - windowStart >= WINDOW_MS) {
        windowStart = now;
        messages = 0;
        bytes = 0;
      }
      messages += 1;
      bytes += size;
      return messages <= MAX_MESSAGES_PER_SECOND && bytes <= MAX_BYTES_PER_SECOND;
    },
  };
}
