// Tells the open trash list that the trash changed elsewhere: /ws page events (other tabs and users) and
// the sidebar's Move to Trash / Undo in this tab.
import { getSocket, type Socket } from "../../common/realtime/index.ts";
import { sidebarStore } from "../sidebar/index.ts";
import type { TrashContext } from "./types.ts";

export interface TrashLiveSources {
  socket(ctx: TrashContext): Pick<Socket, "subscribe" | "onReset"> | null;
  sidebar: {
    getState(): { lastTrashed: string | null; lastMove?: unknown; favorites: unknown; pages: unknown };
    subscribe(listener: () => void): () => void;
  };
}

const defaultSources: TrashLiveSources = {
  socket: (ctx) => (typeof window === "undefined" ? null : getSocket(ctx.account, ctx.userId, ctx.workspaceId)),
  sidebar: sidebarStore,
};

const TRASH_EVENTS: readonly string[] = ["page.trashed", "page.restored", "page.deleted"];

type SidebarSnapshot = ReturnType<TrashLiveSources["sidebar"]["getState"]>;

function trashChanged(before: SidebarSnapshot, next: SidebarSnapshot): boolean {
  if (next.lastTrashed !== before.lastTrashed) {
    // A move also clears lastTrashed; Undo clears it without touching lastMove.
    return next.lastTrashed !== null || next.lastMove === before.lastMove;
  }
  // The same page trashed again keeps its id. The sidebar still writes a new favorites list after each
  // Move to Trash, without new pages (a tree reload replaces both).
  return next.lastTrashed !== null && next.favorites !== before.favorites && next.pages === before.pages;
}

/** Calls `onChange` after each change; returns the unsubscribe. */
export function watchTrash(ctx: TrashContext, onChange: () => void, sources = defaultSources): () => void {
  let previous = sources.sidebar.getState();
  const offs = [
    sources.sidebar.subscribe(() => {
      const before = previous;
      previous = sources.sidebar.getState();
      if (trashChanged(before, previous)) onChange();
    }),
  ];
  const socket = sources.socket(ctx);
  if (socket !== null) {
    offs.push(
      socket.subscribe((event) => {
        if (TRASH_EVENTS.includes(event.event)) onChange();
      }),
      socket.onReset(onChange),
    );
  }
  return () => {
    for (const off of offs) off();
  };
}
