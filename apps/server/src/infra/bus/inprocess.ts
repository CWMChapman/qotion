import type { WorkspaceId } from "@tn/core/contracts";
import { encodeBusMessage } from "./encode.ts";
import type { Bus, BusMessage } from "./port.ts";

export { encodeBusMessage, MAX_BUS_PAYLOAD_BYTES } from "./encode.ts";

export type BusLogger = {
  error: (obj: unknown, msg: string) => void;
};

const defaultLogger: BusLogger = {
  error: (obj, msg) => console.error(msg, obj),
};

export function dispatchBusSubscribers(
  subscribers: Map<WorkspaceId, Set<(msg: BusMessage) => void>>,
  msg: BusMessage,
  logger: BusLogger,
): void {
  const subs = subscribers.get(msg.workspaceId);
  if (!subs || subs.size === 0) return;
  for (const fn of [...subs]) {
    try {
      fn(msg);
    } catch (err) {
      logger.error({ err, workspaceId: msg.workspaceId }, "bus subscriber error");
    }
  }
}

export function addBusSubscriber(
  subscribers: Map<WorkspaceId, Set<(msg: BusMessage) => void>>,
  workspaceId: WorkspaceId,
  fn: (msg: BusMessage) => void,
): () => void {
  let subs = subscribers.get(workspaceId);
  if (!subs) {
    subs = new Set();
    subscribers.set(workspaceId, subs);
  }
  subs.add(fn);
  return () => {
    const current = subscribers.get(workspaceId);
    if (!current) return;
    current.delete(fn);
    if (current.size === 0) {
      subscribers.delete(workspaceId);
    }
  };
}

/** Single-process Bus: synchronous fan-out per workspaceId; handler errors caught and logged. */
export function createInProcessBus(opts?: { logger?: BusLogger }): Bus {
  const logger = opts?.logger ?? defaultLogger;
  const subscribers = new Map<WorkspaceId, Set<(msg: BusMessage) => void>>();

  return {
    publish(msg) {
      encodeBusMessage(msg);
      dispatchBusSubscribers(subscribers, msg, logger);
    },
    subscribe(workspaceId, fn) {
      return addBusSubscriber(subscribers, workspaceId, fn);
    },
    async close() {
      subscribers.clear();
    },
  };
}
