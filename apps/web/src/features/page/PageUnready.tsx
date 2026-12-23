// What `PageView` shows while it has no PageDetail for the requested page.
import { useSyncExternalStore, type ReactElement } from "react";
import { CollectionId, type PageId, type UserId } from "@tn/core/contracts";
import { isNotCachedText } from "../../common/offline/errors.ts";
import { NeedsConnection } from "../../common/ui/NeedsConnection.tsx";
import { Skeleton } from "../../common/ui/Skeleton.tsx";
import { DatabaseLoading } from "../database/index.ts";
import { sidebarStore } from "../sidebar/index.ts";
import { pageClassesFor } from "./pageClasses.ts";
import { usePagePrefs } from "./prefs.ts";
import type { PageState } from "./storeTypes.ts";

/** Title and three lines in the page column; `Skeleton` shows them only when a first load is slow. */
function PageSkeleton({ userId }: { userId: UserId }): ReactElement {
  const prefs = usePagePrefs(userId);
  return (
    <div className={pageClassesFor(prefs)}>
      <div className="page-inner">
        <Skeleton className="page-skeleton" label="Loading page" />
      </div>
    </div>
  );
}

/** A page the sidebar knows is a database waits in the database's own shell, so its title does not move. */
function UnreadySkeleton({ pageId, userId }: { pageId: PageId; userId: UserId }): ReactElement {
  const prefs = usePagePrefs(userId);
  const isDatabase = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().databaseIds?.[pageId] === true);
  const page = useSyncExternalStore(sidebarStore.subscribe, () => sidebarStore.getState().pages?.[pageId]);
  if (!isDatabase) return <PageSkeleton userId={userId} />;
  return (
    <div className={pageClassesFor(prefs)}>
      <DatabaseLoading
        collectionId={CollectionId.parse(pageId)}
        title={page?.title ?? ""}
        onTitleChange={() => undefined}
        chrome={{ icon: page?.icon ?? null, actions: <></> }}
      />
    </div>
  );
}

export function PageUnready({ state, pageId, userId }: { state: PageState; pageId: PageId; userId: UserId }): ReactElement {
  // Before the load effect runs, the store still describes the previous page.
  if (state.loading || state.pageId !== pageId) return <UnreadySkeleton key={pageId} pageId={pageId} userId={userId} />;
  if (isNotCachedText(state.error)) return <NeedsConnection />;
  return (
    <div className="page-missing" role="status">
      {state.error ?? "Page not found"}
    </div>
  );
}
