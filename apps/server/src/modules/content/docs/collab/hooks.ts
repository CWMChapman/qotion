import type { Configuration, connectedPayload, onDisconnectPayload } from "@hocuspocus/server";
import { PageId } from "@tn/core/contracts";
import type { createAuthorize } from "../auth/authorize.ts";
import type { EditorTracker } from "../editors/tracker.ts";
import type { DocStore } from "../store/store.ts";
import { stampAwareness } from "./awareness.ts";
import { announceReadOnly, closeEntry, FORBIDDEN } from "./enforce.ts";
import type { Registry } from "./registry.ts";
import type { CollabContext } from "./types.ts";

export type HookDeps = {
  registry: Registry;
  authorize: ReturnType<typeof createAuthorize>;
  store: DocStore;
  tracker?: EditorTracker;
};

type Hooks = Pick<
  Configuration<CollabContext>,
  "onAuthenticate" | "onLoadDocument" | "onStoreDocument" | "onChange" | "connected" | "onDisconnect" | "beforeHandleAwareness"
>;

/** The Hocuspocus hooks; each one only maps Hocuspocus payloads onto the registry, store and authorizer. */
export function createHooks({ registry, authorize, store, tracker }: HookDeps): Hooks {
  return {
    onAuthenticate: authorize,
    onLoadDocument: async ({ documentName }) => store.load(documentName),
    onStoreDocument: async ({ documentName, document }) => store.store(documentName, document),
    onChange: async (payload) => {
      if (payload.context?.kind === "socket") {
        tracker?.noteChange(payload.documentName, payload.context.userId);
      }
    },

    connected: async (payload: connectedPayload<CollabContext>) => {
      const pageId = PageId.safeParse(payload.documentName);
      const entry = pageId.success ? registry.getEntry(payload.socketId, pageId.data) : undefined;
      if (entry === undefined) return payload.connection.close(FORBIDDEN);
      entry.connection = payload.connection;
      // A close was requested while the connection was still being set up.
      if (entry.closing) return closeEntry(registry, entry, FORBIDDEN);
      announceReadOnly(entry);
    },

    onDisconnect: async (payload: onDisconnectPayload<CollabContext>) => {
      const pageId = PageId.safeParse(payload.documentName);
      if (!pageId.success || payload.context.kind !== "socket") return;
      registry.removeEntry(payload.socketId, pageId.data);
      registry.release(payload.context.info, pageId.data);
    },

    beforeHandleAwareness: async (payload) => {
      const pageId = PageId.safeParse(payload.documentName);
      if (!pageId.success || payload.connection === undefined || payload.context?.kind !== "socket") return;
      const entry = registry.getEntry(payload.socketId, pageId.data);
      if (entry === undefined) return;
      const sender = { userId: entry.userId, userName: payload.context.userName };
      stampAwareness(
        {
          sender,
          owned: entry.ownedAwareness,
          socketId: payload.socketId,
          docOwners: registry.awarenessOwnersFor(pageId.data),
        },
        { states: payload.states, removed: payload.removedClients },
      );
    },
  };
}
