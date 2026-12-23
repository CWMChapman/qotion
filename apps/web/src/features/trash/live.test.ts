import { UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import type { SocketEvent } from "../../common/realtime/index.ts";
import { watchTrash, type TrashLiveSources } from "./live.ts";
import type { TrashContext } from "./types.ts";

const CTX: TrashContext = {
  account: 0,
  userId: UserId.parse("01950000-0000-7000-8000-000000000001"),
  workspaceId: WorkspaceId.parse("01950000-0000-7000-8000-0000000000aa"),
};

function fakeSources() {
  const sidebarListeners = new Set<() => void>();
  const eventListeners = new Set<(event: SocketEvent) => void>();
  const resetListeners = new Set<() => void>();
  const add = <T>(set: Set<T>, listener: T) => {
    set.add(listener);
    return () => void set.delete(listener);
  };
  let state = { lastTrashed: null as string | null, lastMove: null as unknown, favorites: [] as unknown, pages: {} as unknown };
  const sources: TrashLiveSources = {
    socket: () => ({
      subscribe: (listener) => add(eventListeners, listener),
      onReset: (listener) => add(resetListeners, listener),
    }),
    sidebar: { getState: () => state, subscribe: (listener) => add(sidebarListeners, listener) },
  };
  return {
    sources,
    patch: (patch: Partial<typeof state>) => {
      state = { ...state, ...patch };
      for (const listener of sidebarListeners) listener();
    },
    emit: (event: string) => {
      for (const listener of eventListeners) listener({ event } as SocketEvent);
    },
    reset: () => {
      for (const listener of resetListeners) listener();
    },
    listenerCount: () => sidebarListeners.size + eventListeners.size + resetListeners.size,
  };
}

function watched() {
  const fake = fakeSources();
  const onChange = vi.fn();
  const off = watchTrash(CTX, onChange, fake.sources);
  return { ...fake, onChange, off };
}

describe("watchTrash", () => {
  it("follows the sidebar's trash, repeat trash and Undo, and ignores the rest", () => {
    const { patch, onChange } = watched();

    patch({ lastTrashed: "a", favorites: [] });
    expect(onChange).toHaveBeenCalledTimes(1);

    patch({});
    patch({ favorites: [], pages: {} }); // tree reload
    expect(onChange).toHaveBeenCalledTimes(1);

    patch({ lastTrashed: "a", favorites: [] }); // restored elsewhere, then trashed again
    expect(onChange).toHaveBeenCalledTimes(2);

    patch({ lastTrashed: null }); // Undo
    expect(onChange).toHaveBeenCalledTimes(3);

    patch({ lastTrashed: "b", favorites: [] });
    patch({ lastTrashed: null, lastMove: {} }); // move
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it("follows trash socket events and resets only, until unsubscribed", () => {
    const { emit, reset, onChange, off, listenerCount } = watched();

    for (const event of ["page.trashed", "page.restored", "page.deleted"]) emit(event);
    reset();
    emit("page.updated");
    expect(onChange).toHaveBeenCalledTimes(4);

    off();
    expect(listenerCount()).toBe(0);
  });
});
