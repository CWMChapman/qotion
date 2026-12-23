import type { ViewConfigParsed } from "@tn/core/contracts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";

export const hasFilters = (config: ViewConfigParsed): boolean => config.filter !== undefined || config.quickFilters.length > 0;

/** Shown by a view whose filters leave no rows: says so, and clears them (and the view search). */
export function FilteredEmpty({ dbRef, config }: { dbRef: DbRef; config: ViewConfigParsed }) {
  if (!hasFilters(config)) return null;
  const clear = () => {
    databaseActions.setSearch(dbRef.viewId, "");
    databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, filter: undefined, quickFilters: [] }));
  };
  return (
    <div className="empty-view filtered-empty">
      <span>No pages match the filters</span>
      <button type="button" className="btn-ghost" onClick={clear}>
        Clear filters
      </button>
    </div>
  );
}
