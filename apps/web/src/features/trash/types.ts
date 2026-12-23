import type { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { TrashEntry } from "./entries.ts";

/** The active account and workspace the trash panel reads and writes in. */
export interface TrashContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

export interface TrashState {
  entries: readonly TrashEntry[];
  nextCursor: string | null;
  query: string;
  /** The first load only; later searches keep the list and set `searching`. */
  loading: boolean;
  searching: boolean;
  loadingMore: boolean;
  /** Ids with a restore/delete request in flight; their row buttons are disabled. */
  pending: readonly PageId[];
  error: string | null;
  /** Outcome of the last restore/delete ("Restored …", "Deleted N pages forever."). */
  notice: string | null;
  /** The page `notice` is about, when it can be opened (a restore). */
  restoredId: PageId | null;
}
