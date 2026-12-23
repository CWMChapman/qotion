// When to send the new positions of broken range anchors.
import type { HealAnchorItem } from "@tn/core/contracts";
import { createHealRefusals, healBatch, healDelayMs } from "./anchors/heal.ts";

export interface HealSchedulerPorts {
  /** Cheap: whether any thread is broken. Asked on every pass. */
  hasCandidates(): boolean;
  /** Heals the current doc calls for. Searches the page, so only read when the timer fires. */
  candidates(): HealAnchorItem[];
  isLeader(): boolean;
  send(items: HealAnchorItem[]): void;
  random(): number;
}

export interface HealScheduler {
  /** The anchors were resolved again. */
  pass(): void;
  /** The doc changed: the leader waits for it to be idle again, and sent items may be tried once more. */
  docChanged(): void;
  stop(): void;
}

export function createHealScheduler(ports: HealSchedulerPorts): HealScheduler {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Sent once per doc state, so an answer that changes nothing cannot loop.
  let sent = createHealRefusals();
  const stop = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };
  const fire = (): void => {
    timer = undefined;
    const items = healBatch(ports.candidates(), sent);
    if (items.length === 0) return;
    items.forEach((item) => sent.refuse(item));
    ports.send(items);
  };
  const arm = (): void => {
    timer = setTimeout(fire, healDelayMs(ports.isLeader(), ports.random()));
  };
  return {
    pass() {
      if (!ports.hasCandidates()) return stop();
      if (timer === undefined) arm();
    },
    docChanged() {
      sent = createHealRefusals();
      if (timer === undefined || !ports.isLeader()) return;
      stop();
      arm();
    },
    stop,
  };
}
