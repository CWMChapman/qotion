import type { Push } from "./port.ts";

/** `PUSH=none`: Web Push delivery is disabled. */
export function createNonePush(): Push {
  return {
    enabled: false,
    vapidPublicKey: null,
    async send() {
      return { ok: false, gone: false, status: null };
    },
  };
}
