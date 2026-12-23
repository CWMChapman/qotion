import { useLayoutEffect, useMemo, useRef, type ReactElement } from "react";
import { CollectionId, PageId, RowId, ViewId } from "@tn/core/contracts";
import { FIXTURE_WORKSPACE, activeWorkspace, navigate, openRow, pagePath, useLocation, withQuery } from "../../common/routing/index.ts";
import { databaseSelectors, useDatabase } from "../database/index.ts";
import { PageView, type DatabaseBody } from "./PageView.tsx";
import { Peek } from "./Peek.tsx";
import { usePage } from "./useStore.ts";

/** The open mode (side, center, full page) is remembered per view; without `?v` that is the first one. */
function useViewKey(peekDb: CollectionId | null, viewId: ViewId | undefined): string {
  const first = useDatabase((s) => (peekDb === null ? undefined : databaseSelectors.bundle(s, peekDb)?.views[0]?.config.id));
  return viewId ?? first ?? peekDb ?? "";
}

/**
 * `/p/:pageId`: renders the page (or database view when `detail.isDatabase` is true, with `?v`) and the row side peek (`?peek`).
 */
export function PageRoute({ pageId }: { pageId: string }): ReactElement {
  const location = useLocation();
  const parsed = PageId.safeParse(pageId);
  const id = parsed.success ? parsed.data : null;
  const isDatabase = usePage((s) => id !== null && s.detail?.page.id === id && s.detail.isDatabase === true);

  const here = `${location.pathname}${location.search}`;
  const params = new URLSearchParams(location.search);
  const viewParsed = ViewId.safeParse(params.get("v"));
  const viewId = viewParsed.success ? viewParsed.data : undefined;
  const peekParsed = RowId.safeParse(params.get("peek"));
  // `?peekDb` names the row's database when the peek is open over a page that hosts it inline.
  const hostedDb = CollectionId.safeParse(params.get("peekDb"));
  const peekDb = hostedDb.success ? hostedDb.data : isDatabase ? CollectionId.parse(id) : null;
  const peekRow = peekDb !== null && peekParsed.success ? peekParsed.data : null;

  // Over a host page `?v` is not the database's view; `?peekView` is.
  const hostedView = ViewId.safeParse(params.get("peekView"));
  const viewKey = useViewKey(peekDb, hostedDb.success ? hostedView.data : viewId);

  // The database callbacks read the URL through a ref: `?peek` changes must not re-render the table with new props.
  const hereRef = useRef(here);
  const viewKeyRef = useRef(viewKey);
  useLayoutEffect(() => {
    hereRef.current = here;
    viewKeyRef.current = viewKey;
  }, [here, viewKey]);
  const database = useMemo<DatabaseBody | null>(
    () =>
      id === null
        ? null
        : {
            viewId,
            onSelectView: (view) => navigate(withQuery(hereRef.current, { v: view })),
            onOpenRow: (row) =>
              openRow({ rowId: row, fullPath: pagePath(activeWorkspace() ?? FIXTURE_WORKSPACE, row), viewKey: viewKeyRef.current }, hereRef.current),
          },
    [id, viewId],
  );

  if (id === null) return <PageView pageId={pageId} database={null} />;

  return (
    <>
      <PageView pageId={id} database={database} />
      {peekRow !== null && peekDb !== null && (
        <Peek
          rowId={peekRow}
          collectionId={peekDb}
          viewKey={viewKey}
          onClose={() => navigate(withQuery(here, { peek: undefined, peekDb: undefined, peekView: undefined }))}
          onStep={(row) => navigate(withQuery(here, { peek: row }))}
        />
      )}
    </>
  );
}
