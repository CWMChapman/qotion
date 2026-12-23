// The page store's mutable internals and the small writes on them, shared by the save paths.
import type { PageId } from "@tn/core/contracts";
import type { PageApi, PageContext } from "./api.ts";
import type { PageState, RecentPage } from "./storeTypes.ts";

export const RECENT_CAP = 12;

export interface PendingSave {
  pageId: PageId;
  title: string;
  ifMatch: number;
  /** Set when sent, so a resend on page hide replays the same mutation. */
  clientMutationId?: string;
}

export interface Internals {
  api: PageApi;
  debounceMs: number;
  newId: () => string;
  listeners: Set<() => void>;
  state: PageState;
  ctx: PageContext | null;
  savedTitle: string;
  pendingSave: PendingSave | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  requestSeq: number;
  /** The title PATCH currently on the wire. */
  inFlight: PendingSave | null;
}

export function setState(internals: Internals, patch: Partial<PageState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Could not save the page";
}

export function withRecent(recent: readonly RecentPage[], entry: RecentPage): readonly RecentPage[] {
  return [entry, ...recent.filter((item) => item.id !== entry.id)].slice(0, RECENT_CAP);
}

export function clearTimer(internals: Internals): void {
  if (internals.timer !== undefined) {
    clearTimeout(internals.timer);
    internals.timer = undefined;
  }
}

export function applyDraft(internals: Internals, title: string): void {
  const detail = internals.state.detail;
  if (detail === null) return;
  setState(internals, { draftTitle: title, detail: { ...detail, page: { ...detail.page, title } } });
}
