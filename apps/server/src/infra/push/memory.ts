import { systemClock, type Clock } from "../../ids.ts";
import type { MemoryPush, MemoryPushRecord } from "./port.ts";

/** Captures every push in memory; the test outbox reads it back. Never used in production (env refuses it). */
export function createMemoryPush(clock: Clock = systemClock): MemoryPush {
  const sent: MemoryPushRecord[] = [];
  return {
    enabled: true,
    vapidPublicKey: null,
    sent,
    async send(target, message) {
      sent.push({
        userId: target.userId,
        endpoint: target.endpoint,
        message,
        at: clock.now(),
      });
      return { ok: true, gone: false, status: 201 };
    },
  };
}
