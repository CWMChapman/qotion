import { useState } from "react";
import type { ViewId } from "@tn/core/contracts";
import { QuickChip } from "./components/toolbar/QuickChip.tsx";
import { RulesChip } from "./components/toolbar/RulesChip.tsx";
import { SortChip } from "./components/toolbar/SortChip.tsx";
import type { DbRef } from "./selectors.ts";

/** Tracks per-view chip-bar visibility, clearing any manual override when filters/sorts are added or cleared. */
export function useChipBarOpen(activeId: ViewId, hasBar: boolean): [boolean, () => void] {
  const [barToggled, setBarToggled] = useState<Record<ViewId, boolean>>({});
  const [hadBar, setHadBar] = useState<Record<ViewId, boolean>>({});
  if (hadBar[activeId] !== hasBar) {
    setHadBar((all) => ({ ...all, [activeId]: hasBar }));
    if (barToggled[activeId] !== undefined) {
      setBarToggled((all) => {
        const next = { ...all };
        delete next[activeId];
        return next;
      });
    }
  }
  const barShown = barToggled[activeId] ?? hasBar;
  return [barShown, () => setBarToggled((all) => ({ ...all, [activeId]: !barShown }))];
}

/** The chips under the view bar: sort, saved filter, quick filters. Each chip edits the view through the store. */
export function ChipRow({ dbRef }: { dbRef: DbRef }) {
  return (
    <div className="filter-bar page-pad">
      <SortChip dbRef={dbRef} />
      <RulesChip dbRef={dbRef} />
      <QuickChip dbRef={dbRef} />
    </div>
  );
}
