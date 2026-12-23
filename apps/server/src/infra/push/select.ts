import type { Env } from "../../env.ts";
import type { Clock } from "../../ids.ts";
import { createMemoryPush } from "./memory.ts";
import { createNonePush } from "./none.ts";
import type { Push } from "./port.ts";
import { createWebPush, type PushLogger } from "./webpush.ts";

export interface PushDeps {
  clock: Clock;
  log: PushLogger;
}

/** Picks the adapter from the validated env (`env.push`); callers never branch on the vendor. */
export function createPush(config: Env["push"], deps: PushDeps): Push {
  switch (config.kind) {
    case "memory":
      return createMemoryPush(deps.clock);
    case "none":
      return createNonePush();
    case "webpush":
      return createWebPush({
        publicKey: config.publicKey,
        privateKey: config.privateKey,
        subject: config.subject,
        log: deps.log,
      });
  }
}
