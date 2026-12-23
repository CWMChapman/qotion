import type { Hocuspocus } from "@hocuspocus/server";
import { CLOSE_GOING_AWAY } from "./limits.ts";
import type { Registry } from "./registry.ts";
import type { Revalidator } from "./revalidate.ts";
import type { CollabContext } from "./types.ts";

const DRAIN_TIMEOUT_MS = 10_000;

/** Closes every connection and waits (bounded) until every document was saved and unloaded. */
async function drain(hocuspocus: Hocuspocus<CollabContext>): Promise<void> {
  if (hocuspocus.getDocumentsCount() === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const drained = new Promise<void>((resolve) => {
    hocuspocus.configuration.extensions.push({
      afterUnloadDocument: async ({ instance }) => {
        if (instance.getDocumentsCount() === 0) resolve();
      },
    });
    hocuspocus.closeConnections();
    hocuspocus.flushPendingStores();
  });
  const timedOut = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, DRAIN_TIMEOUT_MS);
  });
  await Promise.race([drained, timedOut]);
  clearTimeout(timer);
}

export type StopDeps = { hocuspocus: Hocuspocus<CollabContext>; registry: Registry; revalidator: Revalidator };

/** The shutdown routine; calling it again returns the first run's promise. */
export function createStop({ hocuspocus, registry, revalidator }: StopDeps): () => Promise<void> {
  let stopping: Promise<void> | undefined;
  return () =>
    (stopping ??= (async () => {
      revalidator.stop();
      for (const info of registry.sockets()) info.socket.close(CLOSE_GOING_AWAY, "server-stopping");
      await drain(hocuspocus);
    })());
}
