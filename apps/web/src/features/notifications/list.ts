// Store internals shared by the actions: state writes and the (supersedable) list requests.
import type { NotificationItem } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { isOfflineFailure, OFFLINE_MESSAGES, OFFLINE_UNSUPPORTED } from "../../common/offline/errors.ts";
import type { NotificationsApi } from "./api.ts";
import type { NotificationsContext, NotificationsState } from "./types.ts";

export interface Internals {
  api: NotificationsApi;
  newId: () => string;
  now: () => Date;
  ctx: NotificationsContext | null;
  state: NotificationsState;
  listeners: Set<() => void>;
  loadSeq: number;
}

export function setState(internals: Internals, patch: Partial<NotificationsState>): void {
  internals.state = { ...internals.state, ...patch };
  for (const listener of internals.listeners) listener();
}

export function errorMessage(err: unknown): string {
  if (isOfflineFailure(err)) return OFFLINE_MESSAGES[OFFLINE_UNSUPPORTED];
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Notification request failed";
}

function mergeItems(existing: readonly NotificationItem[], incoming: readonly NotificationItem[]): NotificationItem[] {
  const seen = new Set(existing.map((item) => item.id));
  const next = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      next.push(item);
    }
  }
  return next;
}

/** (Re)loads the first page of the current filter; an older request still in flight is dropped. */
export async function loadList(internals: Internals, ctx: NotificationsContext): Promise<void> {
  const seq = ++internals.loadSeq;
  setState(internals, { loading: true, error: null });
  try {
    const { unreadOnly, archived } = internals.state;
    const res = await internals.api.list(ctx, { unreadOnly, archived });
    if (seq !== internals.loadSeq) return;
    setState(internals, {
      workspaceId: ctx.workspaceId,
      items: res.items,
      nextCursor: res.nextCursor,
      unreadCount: res.unreadCount,
      loading: false,
      loadingMore: false,
    });
  } catch (err) {
    if (seq !== internals.loadSeq) return;
    setState(internals, { loading: false, error: errorMessage(err) });
  }
}

export async function loadMoreAction(internals: Internals): Promise<void> {
  const ctx = internals.ctx;
  const cursor = internals.state.nextCursor;
  if (ctx === null || cursor === null || internals.state.loadingMore) return;
  setState(internals, { loadingMore: true, error: null });
  const seq = internals.loadSeq;
  try {
    const { unreadOnly, archived } = internals.state;
    const res = await internals.api.list(ctx, { cursor, unreadOnly, archived });
    // The list was reloaded meanwhile: this page belongs to the old one.
    if (seq !== internals.loadSeq) return;
    setState(internals, {
      items: mergeItems(internals.state.items, res.items),
      nextCursor: res.nextCursor,
      unreadCount: res.unreadCount,
      loadingMore: false,
    });
  } catch (err) {
    setState(internals, { loadingMore: false, error: errorMessage(err) });
  }
}

export async function refreshCountAction(internals: Internals): Promise<void> {
  const ctx = internals.ctx;
  if (ctx === null) return;
  try {
    const res = await internals.api.list(ctx, { limit: 1, unreadOnly: internals.state.unreadOnly });
    setState(internals, { unreadCount: res.unreadCount });
  } catch {
    // Keep existing count if background sync fails.
  }
}

