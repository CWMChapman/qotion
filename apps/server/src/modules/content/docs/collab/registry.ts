import type { PageId, UserId } from "@tn/core/contracts";
import { MAX_DOCS_PER_SOCKET } from "./limits.ts";
import type { DocEntry, SocketInfo } from "./types.ts";

const entryKey = (socketId: string, pageId: PageId): string => `${socketId}:${pageId}`;

function releaseEntryAwareness(
  awarenessOwners: Map<PageId, Map<number, string>>,
  entry: DocEntry | undefined,
  pageId: PageId,
): void {
  const owners = awarenessOwners.get(pageId);
  if (owners === undefined || entry === undefined) return;
  for (const clientId of entry.ownedAwareness) {
    if (owners.get(clientId) === entry.socketId) owners.delete(clientId);
  }
  if (owners.size === 0) awarenessOwners.delete(pageId);
}

export type Registry = ReturnType<typeof createRegistry>;

/** Open sockets and the (socket, page) pairs on them: the only state revocation needs. */
export function createRegistry() {
  const sockets = new Set<SocketInfo>();
  const entries = new Map<string, DocEntry>();
  const awarenessOwners = new Map<PageId, Map<number, string>>();

  return {
    addSocket(info: SocketInfo, maxPerUser: number): boolean {
      let count = 0;
      for (const s of sockets) if (s.userId === info.userId) count += 1;
      if (count >= maxPerUser) return false;
      sockets.add(info);
      return true;
    },
    userSocketCount(userId: UserId): number {
      let count = 0;
      for (const s of sockets) if (s.userId === userId) count += 1;
      return count;
    },
    removeSocket(info: SocketInfo): void {
      sockets.delete(info);
    },
    sockets: (): SocketInfo[] => [...sockets],

    /** Synchronous so concurrent authentications cannot both take the last slot. */
    claim(info: SocketInfo, pageId: PageId): boolean {
      if (!info.claims.has(pageId) && info.claims.size >= MAX_DOCS_PER_SOCKET) return false;
      info.claims.add(pageId);
      return true;
    },
    release(info: SocketInfo, pageId: PageId): void {
      info.claims.delete(pageId);
    },

    addEntry(entry: DocEntry): void {
      entries.set(entryKey(entry.socketId, entry.pageId), entry);
    },
    getEntry: (socketId: string, pageId: PageId): DocEntry | undefined => entries.get(entryKey(socketId, pageId)),
    awarenessOwnersFor(pageId: PageId): Map<number, string> {
      let owners = awarenessOwners.get(pageId);
      if (owners === undefined) {
        owners = new Map();
        awarenessOwners.set(pageId, owners);
      }
      return owners;
    },
    removeEntry(socketId: string, pageId: PageId): void {
      const key = entryKey(socketId, pageId);
      const entry = entries.get(key);
      entries.delete(key);
      releaseEntryAwareness(awarenessOwners, entry, pageId);
    },
    entries: (): DocEntry[] => [...entries.values()],
    entriesOfSocket(info: SocketInfo): DocEntry[] {
      return [...entries.values()].filter((e) => e.info === info);
    },
    entriesOfPages(pageIds: ReadonlySet<PageId>): DocEntry[] {
      return [...entries.values()].filter((e) => pageIds.has(e.pageId));
    },
  };
}
