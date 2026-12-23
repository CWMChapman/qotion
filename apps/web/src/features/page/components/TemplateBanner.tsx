import { useEffect, useSyncExternalStore, type ReactElement } from "react";
import { PageId, RowId, ViewId, type CollectionId } from "@tn/core/contracts";
import { Link, pagePath, useLocation } from "../../../common/routing/index.ts";
import { IconDatabase } from "../../../common/ui/index.ts";
import { useAccountStore } from "../../account/index.ts";
import { databaseActions, useDatabase } from "../../database/index.ts";
import { sidebarStore } from "../../sidebar/index.ts";
import "./TemplateBanner.css";

export interface TemplateBannerProps {
  pageId: PageId;
  collectionId: CollectionId | null;
}

/** The view the template was opened from (`?v=`), and the page that hosts it. */
function useBackTarget(collectionId: CollectionId | null): { pageId: string | null; v: string | undefined } {
  const from = ViewId.safeParse(new URLSearchParams(useLocation().search).get("v"));
  const view = useDatabase((s) => (from.success ? s.views[from.data] : undefined));
  return { pageId: view?.hostPageId ?? collectionId, v: from.success ? from.data : undefined };
}

/** The bar on a database template's page. It also reads the template's values for the property list below. */
export function TemplateBanner({ pageId, collectionId }: TemplateBannerProps): ReactElement | null {
  const bound = useDatabase((s) => s.scope !== null);
  const title = useDatabase((s) => (collectionId === null ? undefined : s.collections[collectionId]?.title));
  const current = useAccountStore((s) => s.current);
  const workspace = useAccountStore((s) => s.workspace);
  const back = useBackTarget(collectionId);
  // The database's page has the collection's id.
  const icon = useSyncExternalStore(sidebarStore.subscribe, () =>
    collectionId === null ? null : (sidebarStore.getState().pages[PageId.parse(collectionId)]?.icon ?? null),
  );
  useEffect(() => {
    if (bound && collectionId !== null) void databaseActions.showTemplateRow(RowId.parse(pageId), collectionId);
  }, [bound, pageId, collectionId]);
  if (collectionId === null || back.pageId === null) return null;
  const database = (
    <>
      {icon === null ? <IconDatabase size={14} /> : <span aria-hidden="true">{icon}</span>}
      {title === undefined || title === "" ? "Untitled" : title}
    </>
  );
  return (
    <div className="template-banner" role="region" aria-label="Template notice">
      <span>You’re editing a template in </span>
      {current === null || workspace === null ? (
        <span className="template-banner__db">{database}</span>
      ) : (
        <Link className="template-banner__db" to={pagePath({ n: String(current.index), slug: workspace.workspace.slug }, back.pageId, { v: back.v })}>
          {database}
        </Link>
      )}
    </div>
  );
}
