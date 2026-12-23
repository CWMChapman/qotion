import type { DbRef } from "../../store.ts";
import { QuickChip } from "./QuickChip.tsx";
import { RulesChip } from "./RulesChip.tsx";
import { SortChip } from "./SortChip.tsx";
import "./Toolbar.css";

export interface FilterBarProps {
  dbRef: DbRef;
}

/** The chips row under the view tabs: sort, saved filter, then quick filters. Each chip edits the view through the store. */
export function FilterBar({ dbRef }: FilterBarProps) {
  return (
    <div className="filter-bar page-pad">
      <SortChip dbRef={dbRef} />
      <span className="filter-sep" />
      <RulesChip dbRef={dbRef} />
      <QuickChip dbRef={dbRef} />
    </div>
  );
}
