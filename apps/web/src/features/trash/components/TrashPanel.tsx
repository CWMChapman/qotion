import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import type { PageId } from "@tn/core/contracts";
import { navigate, pagePath, useDocumentTitle } from "../../../common/routing/index.ts";
import { IconSearch, toastStore } from "../../../common/ui/index.ts";
import { useAccount } from "../../account/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import { watchTrash } from "../live.ts";
import { placeLabel } from "../place.ts";
import { trashStore, type TrashContext, type TrashEntry } from "../store.ts";
import { useShiftLock } from "../useShiftLock.ts";
import { useTrashStore } from "../useStore.ts";
import { DeleteForeverDialog } from "./DeleteForeverDialog.tsx";
import { TrashRow } from "./TrashRow.tsx";
import { useRowFocus } from "./useRowFocus.ts";
import "./TrashPanel.css";

const titleOf = (entry: TrashEntry): string => (entry.title === "" ? "Untitled" : entry.title);

/** `/u/:n/w/:slug/trash`: the workspace trash, searchable, with restore and delete-forever actions. */
export function TrashPanel(): ReactElement {
  useDocumentTitle("Trash");
  const account = useAccount();
  const entries = useTrashStore((s) => s.entries);
  const nextCursor = useTrashStore((s) => s.nextCursor);
  const query = useTrashStore((s) => s.query);
  const loading = useTrashStore((s) => s.loading);
  const searching = useTrashStore((s) => s.searching);
  const restoredId = useTrashStore((s) => s.restoredId);
  const loadingMore = useTrashStore((s) => s.loadingMore);
  const pending = useTrashStore((s) => s.pending);
  const error = useTrashStore((s) => s.error);
  const notice = useTrashStore((s) => s.notice);
  const [confirming, setConfirming] = useState<TrashEntry | null>(null);

  const ws = { n: String(account.accountIndex), slug: account.workspace.slug };
  const ctx = useMemo<TrashContext>(
    () => ({ account: account.accountIndex, userId: account.userId, workspaceId: account.workspace.id }),
    [account.accountIndex, account.userId, account.workspace.id],
  );

  useEffect(() => {
    trashStore.actions.setContext(ctx);
    void trashStore.actions.load(ctx);
    const unwatch = watchTrash(ctx, () => void trashStore.actions.refresh(ctx));
    return () => {
      unwatch();
      trashStore.actions.reset();
    };
  }, [ctx]);

  // The outcome is a toast: an inline line would shift every row under the pointer.
  useEffect(() => {
    if (notice === null) return;
    const open = restoredId === null ? undefined : pagePath({ n: String(account.accountIndex), slug: account.workspace.slug }, restoredId);
    toastStore.show({
      message: notice,
      ...(open === undefined ? {} : { action: { label: "Open", onAction: () => navigate(open) } }),
    });
  }, [notice, restoredId, account.accountIndex, account.workspace.slug]);

  const teams = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().teams);
  const isLocked = useShiftLock(useMemo(() => entries.map((entry) => entry.id), [entries]));

  const panel = useRef<HTMLDivElement>(null);
  const noteLeaving = useRowFocus(panel, entries);
  const indexOf = (pageId: PageId): number => entries.findIndex((entry) => entry.id === pageId);

  const restore = (pageId: PageId): void => {
    if (isLocked()) return;
    noteLeaving(indexOf(pageId));
    void trashStore.actions.restore(pageId, ctx);
  };
  const deleteForever = (pageId: PageId): void => {
    setConfirming(null);
    noteLeaving(indexOf(pageId));
    void trashStore.actions.deleteForever(pageId, ctx);
  };

  return (
    <div className="trash-panel" ref={panel}>
      <h1 className="trash-panel__heading">Trash</h1>
      <p className="trash-panel__hint">Pages in the trash are permanently deleted after 30 days.</p>
      <div className="trash-panel__search">
        <IconSearch size={16} />
        <input
          role="searchbox"
          aria-label="Search trash"
          placeholder="Search trash..."
          value={query}
          onChange={(event) => trashStore.actions.setQuery(event.target.value, ctx)}
        />
        {searching && <span className="trash-panel__spinner" role="status" aria-label="Searching trash" />}
      </div>
      {error !== null && (
        <p className="trash-panel__error" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className="trash-panel__status">Loading trash…</p>
      ) : entries.length === 0 ? (
        !searching && (
        <p className="trash-panel__status">
          {query.trim() === "" ? "Trash is empty." : "No pages match your search."}
        </p>
        )
      ) : (
        <ul className="trash-panel__list">
          {entries.map((entry) => (
            <TrashRow
              key={entry.id}
              title={titleOf(entry)}
              place={placeLabel(entry, teams)}
              trashedAt={entry.trashedAt}
              isDatabase={entry.isDatabase}
              to={pagePath(ws, entry.id)}
              pending={pending.includes(entry.id)}
              onRestore={() => restore(entry.id)}
              onDelete={() => {
                if (!isLocked()) setConfirming(entry);
              }}
            />
          ))}
        </ul>
      )}
      {nextCursor !== null && !loading && (
        <button
          type="button"
          className="btn-ghost"
          disabled={loadingMore}
          onClick={() => void trashStore.actions.loadMore(ctx)}
        >
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
      {confirming !== null && (
        <DeleteForeverDialog
          title={titleOf(confirming)}
          onCancel={() => setConfirming(null)}
          onConfirm={() => deleteForever(confirming.id)}
        />
      )}
    </div>
  );
}
