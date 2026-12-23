import type { Clock } from "../../ids.ts";
import type { MailMessage, MemoryMailer } from "./port.ts";

/** Captures every message in memory; the test outbox reads it back. Never used in production (env refuses it). */
export function createMemoryMailer(clock: Clock): MemoryMailer {
  const items: Array<MailMessage & { at: Date }> = [];
  return {
    kind: "memory",
    async send(msg) {
      items.push({ ...msg, at: clock.now() });
    },
    sent(to) {
      return to === undefined ? [...items] : items.filter((item) => item.to === to);
    },
  };
}
