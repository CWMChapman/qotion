import { memo, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type CollectionBundle, type CollectionId, type RowId, type View, type ViewConfigParsed, type ViewId, measureFilter } from "@tn/core/contracts";
import { useStableCallback } from "../../common/hooks/useStableCallback.ts";
import { useLocation } from "../../common/routing/index.ts";
import { membersVersion, subscribeMembers } from "../people/index.ts";
import { Skeleton } from "../../common/ui/Skeleton.tsx";
import { NeedsConnection } from "../../common/ui/NeedsConnection.tsx";
import { DbNotices } from "./components/notices/DbNotices.tsx";
import { Toolbar } from "./components/toolbar/Toolbar.tsx";
import { ViewTabs } from "./components/toolbar/ViewTabs.tsx";
import { useLiveViewConfig } from "./components/toolbar/hooks.ts";
import { ViewBody } from "./components/view-body/ViewBody.tsx";
import { PeekedRowContext, createPeekedRowStore } from "./components/view-body/types.ts";
import { ChipRow, useChipBarOpen } from "./DatabaseChips.tsx";
import { DatabaseHeader, type DatabaseChrome } from "./DatabaseHeader.tsx";
import { queryContext } from "./queryContext.ts";
import type { DbRef } from "./selectors.ts";
import { databaseActions, databaseSelectors, getNavList, setNavList } from "./store.ts";
import { useDatabase } from "./useStore.ts";
import "./DatabaseView.css";

export interface DatabaseViewProps {
  collectionId: CollectionId;
  /** Which view to show; defaults to the database's first view. */
  viewId?: ViewId;
  /** A linked database inside a page: no header, and it does not take over the peek order. */
  inline?: boolean;
  /** The user cannot edit: the toolbar offers no "New". */
  readOnly?: boolean;
  /** The page is in Trash: its rows cannot be read, which is not a lost permission. */
  trashed?: boolean;
  /** Editable page-backed title for full-page databases. */
  title?: string;
  titleDisabled?: boolean;
  onTitleChange?: (title: string) => void;
  /** Page actions and icon for the full-page header. */
  chrome?: DatabaseChrome;
  onSelectView: (id: ViewId) => void;
  onOpen: (rowId: RowId) => void;
}

/** The view re-renders on its own store changes only, not when the host does (opening or stepping a peek). */
const StableViewBody = memo(ViewBody);

function frameClass(loading: boolean, inline: boolean): string {
  return `database${loading ? " database--loading" : ""}${inline ? " inline" : ""}`;
}

export type DatabaseLoadingProps = Pick<DatabaseViewProps, "collectionId" | "inline" | "title" | "onTitleChange" | "chrome">;

/** A first load keeps the page's own title where it will stay, with bars where the views and rows go. */
export function DatabaseLoading({ collectionId, inline = false, title, onTitleChange, chrome }: DatabaseLoadingProps) {
  return (
    <div className={frameClass(true, inline)}>
      {!inline && title !== undefined && <DatabaseHeader collectionId={collectionId} title={title} description="" disabled onTitleChange={onTitleChange} chrome={chrome} />}
      <Skeleton className="db-skeleton page-pad" label="Loading database" />
    </div>
  );
}

/**
 * Loads the database on mount, then shows it. A database the user cannot read (or that is deleted) says so.
 * The header stays mounted from loading to ready: remounting it closed a page menu opened during the load.
 */
export function DatabaseView({
  collectionId,
  viewId,
  inline = false,
  readOnly,
  trashed = false,
  title,
  titleDisabled,
  onTitleChange,
  chrome,
  onSelectView,
  onOpen,
}: DatabaseViewProps) {
  const hint = inline ? viewId : undefined;
  const selectView = useStableCallback(onSelectView);
  const open = useStableCallback(onOpen);
  const status = useDatabase((s) => databaseSelectors.status(s, collectionId));
  useEffect(() => {
    void databaseActions.loadCollection(collectionId, hint === undefined ? undefined : { viewId: hint });
  }, [collectionId, hint]);
  const shown = useShownView(collectionId, viewId);
  if (status === "offline_not_cached" || status === "not_found") return <Unreadable status={status} trashed={trashed} />;
  const ready = status === "ready" ? shown : undefined;
  if (status === "ready" && ready === undefined) return null;
  return (
    <div className={frameClass(ready === undefined, inline)}>
      {!inline && (
        <ShellHeader
          collectionId={collectionId}
          collection={ready?.bundle.collection}
          title={title}
          titleDisabled={titleDisabled}
          onTitleChange={onTitleChange}
          chrome={chrome}
        />
      )}
      {ready !== undefined ? (
        <DatabaseContent bundle={ready.bundle} active={ready.active} inline={inline} readOnly={readOnly} onSelectView={selectView} onOpen={open} />
      ) : (
        <Skeleton className="db-skeleton page-pad" label="Loading database" />
      )}
    </div>
  );
}

/** What stands in place of a database that cannot be read. */
function Unreadable({ status, trashed }: { status: "offline_not_cached" | "not_found"; trashed: boolean }) {
  if (status === "offline_not_cached") return <NeedsConnection />;
  return <div className="db-state">{trashed ? "Restore this page to see its contents" : "No access or deleted"}</div>;
}

/** The loaded bundle with the view to show, falling back to the first one. */
function useShownView(collectionId: CollectionId, viewId: ViewId | undefined): { bundle: CollectionBundle; active: View } | undefined {
  const bundle = useDatabase((s) => databaseSelectors.bundle(s, collectionId));
  const active = bundle?.views.find((v) => v.config.id === viewId) ?? bundle?.views[0];
  return bundle === undefined || active === undefined ? undefined : { bundle, active };
}

type ShellHeaderProps = Pick<DatabaseViewProps, "collectionId" | "title" | "titleDisabled" | "onTitleChange" | "chrome"> & {
  /** Absent while loading: the header then shows the host's title only, and cannot be edited. */
  collection: CollectionBundle["collection"] | undefined;
};

function ShellHeader({ collectionId, collection, title, titleDisabled, onTitleChange, chrome }: ShellHeaderProps) {
  const heading = title ?? collection?.title;
  if (heading === undefined) return null;
  return (
    <DatabaseHeader
      collectionId={collectionId}
      title={heading}
      description={collection?.description ?? ""}
      descriptionHidden={collection?.descriptionHidden}
      disabled={collection === undefined || titleDisabled}
      onTitleChange={onTitleChange}
      chrome={chrome}
    />
  );
}

interface DatabaseContentProps {
  bundle: CollectionBundle;
  active: View;
  inline: boolean;
  readOnly?: boolean;
  onSelectView: (id: ViewId) => void;
  onOpen: (rowId: RowId) => void;
}

function viewHasBar(config: ViewConfigParsed | undefined): boolean {
  if (config === undefined) return false;
  const hasFilter = config.filter !== undefined && (config.filter.wrapsRoot === true || measureFilter(config.filter).rules > 0);
  return hasFilter || config.quickFilters.length > 0 || config.sorts.length > 0;
}

/** The row named by `?peek`, for the view to mark. */
function usePeekedRowStore() {
  const peek = new URLSearchParams(useLocation().search).get("peek");
  const [store] = useState(() => createPeekedRowStore(peek));
  useLayoutEffect(() => store.set(peek), [store, peek]);
  return store;
}

/** Everything under the header: the view bar, chips and the active view. */
function DatabaseContent({ bundle, active, inline, readOnly, onSelectView, onOpen }: DatabaseContentProps) {
  const collection = bundle.collection;
  const activeId = active.config.id;
  const dbRef: DbRef = useMemo(() => ({ collectionId: collection.id, viewId: activeId }), [collection.id, activeId]);
  const config = useLiveViewConfig(dbRef);
  const [barShown, toggleChips] = useChipBarOpen(activeId, viewHasBar(config));
  const peeked = usePeekedRowStore();

  useSyncExternalStore(subscribeMembers, membersVersion);
  const ctx = queryContext();
  const rows = useDatabase((s) => databaseSelectors.viewRows(s, dbRef, ctx));
  useEffect(() => {
    if (!inline || getNavList().length === 0) setNavList(rows.map((r) => r.id));
  }, [inline, rows]);

  return (
    <>
      <div className="view-bar page-pad">
        <div className="view-tabs" role="tablist">
          <ViewTabs dbRef={dbRef} onSelectView={onSelectView} />
        </div>
        <Toolbar
          key={activeId}
          dbRef={dbRef}
          chipsOpen={barShown}
          onToggleChips={toggleChips}
          readOnly={readOnly}
          onOpen={onOpen}
        />
      </div>
      <DbNotices />
      {barShown && <ChipRow dbRef={dbRef} />}
      <div className={`view-body view-${active.config.type}`}>
        <PeekedRowContext.Provider value={peeked}>
          <StableViewBody dbRef={dbRef} onOpen={onOpen} />
        </PeekedRowContext.Provider>
      </div>
    </>
  );
}
