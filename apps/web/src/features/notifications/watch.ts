import type { PageId, WatchState } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { isOfflineFailure, OFFLINE_MESSAGES, OFFLINE_UNSUPPORTED } from "../../common/offline/errors.ts";
import type { NotificationsApi } from "./api.ts";
import type { NotificationsState, PushContext, WatchEntry } from "./types.ts";

export interface WatchInternals {
  api: NotificationsApi;
  state: NotificationsState;
  setState(patch: Partial<NotificationsState>): void;
}

function watchErrorOf(err: unknown): string {
  if (isOfflineFailure(err)) return OFFLINE_MESSAGES[OFFLINE_UNSUPPORTED];
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Could not update watch setting";
}

function withWatch(
  watches: Readonly<Record<PageId, WatchEntry>>,
  pageId: PageId,
  entry: WatchEntry,
): Readonly<Record<PageId, WatchEntry>> {
  return { ...watches, [pageId]: entry };
}

export async function loadWatchAction(internals: WatchInternals, ctx: PushContext, pageId: PageId): Promise<void> {
  try {
    const res = await internals.api.getWatch(ctx, pageId);
    const prev = internals.state.watches[pageId];
    internals.setState({
      watches: withWatch(internals.state.watches, pageId, {
        state: res.state,
        saving: prev?.saving ?? false,
        error: null,
      }),
    });
  } catch (err) {
    const prev = internals.state.watches[pageId];
    // 404 means there is no readable page to watch (yet): that is "not watching", not a failure.
    const missing = err instanceof ApiError && err.status === 404;
    // Opening the menu offline asked for nothing, so it says nothing; choosing an option explains itself.
    const quiet = missing || isOfflineFailure(err);
    internals.setState({
      watches: withWatch(internals.state.watches, pageId, {
        state: missing ? "default" : (prev?.state ?? "default"),
        saving: prev?.saving ?? false,
        error: quiet ? null : watchErrorOf(err),
      }),
    });
  }
}

export async function setWatchAction(
  internals: WatchInternals,
  input: { ctx: PushContext; pageId: PageId; next: WatchState },
): Promise<boolean> {
  const { ctx, pageId, next } = input;
  const prev = internals.state.watches[pageId];
  if (prev?.saving) return false;
  const prevState: WatchState = prev?.state ?? "default";
  internals.setState({
    watches: withWatch(internals.state.watches, pageId, { state: next, saving: true, error: null }),
  });
  try {
    const res = await internals.api.putWatch(ctx, pageId, next);
    internals.setState({
      watches: withWatch(internals.state.watches, pageId, { state: res.state, saving: false, error: null }),
    });
    return true;
  } catch (err) {
    internals.setState({
      watches: withWatch(internals.state.watches, pageId, {
        state: prevState,
        saving: false,
        error: watchErrorOf(err),
      }),
    });
    return false;
  }
}
