import { useSyncExternalStore } from "react";
import { useDatabase } from "../../useStore.ts";
import { databaseSelectors } from "../../store.ts";
import { membersVersion, subscribeMembers } from "../../../people/index.ts";
import { BoardView } from "../board/BoardView.tsx";
import { CalendarView } from "../calendar/CalendarView.tsx";
import { ListView } from "../list/ListView.tsx";
import { TableView } from "../table/TableView.tsx";
import { useLiveViewConfig } from "../toolbar/hooks.ts";
import { currentQueryContext } from "./helpers.ts";
import type { ViewBodyProps, ViewRendererProps } from "./types.ts";

/** Reads the view from the store and renders it as a table, board, calendar or list. Unknown or unreadable views say so. */
export function ViewBody({ dbRef, onOpen }: ViewBodyProps) {
  const view = useDatabase((s) => databaseSelectors.view(s, dbRef.viewId));
  const schema = useDatabase((s) => databaseSelectors.schema(s, dbRef.collectionId));
  const config = useLiveViewConfig(dbRef);
  // Member names arrive outside the database store; a new query context re-sorts and re-filters.
  useSyncExternalStore(subscribeMembers, membersVersion);
  if (view === undefined) return null;
  if (config === undefined || config.type === "unknown") return <div className="empty-view">Unsupported view</div>;
  const props: ViewRendererProps = { dbRef, onOpen, config, schema, ctx: currentQueryContext() };
  switch (config.type) {
    case "board":
      return <BoardView {...props} />;
    case "calendar":
      return <CalendarView {...props} />;
    case "list":
      return <ListView {...props} />;
    default:
      return <TableView {...props} />;
  }
}
