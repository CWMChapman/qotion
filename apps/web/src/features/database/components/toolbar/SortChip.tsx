import { IconChevronDown, IconSort, useAnchor } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../store.ts";
import { useDefs, useLiveViewConfig } from "./hooks.ts";
import { SortMenu } from "./SortMenu.tsx";

export interface SortChipProps {
  dbRef: DbRef;
}

/** Filter-bar chip summarising the view's sorts; opens the sort menu, which also adds the first sort. */
export function SortChip({ dbRef }: SortChipProps) {
  const a = useAnchor();
  const sorts = useLiveViewConfig(dbRef)?.sorts ?? [];
  const defs = useDefs(dbRef.collectionId);
  const [first] = sorts;
  const firstName = defs.find((d) => d.id === first?.propertyId)?.name ?? "";
  const label = sorts.length === 0 ? "Sort" : sorts.length === 1 ? firstName : `${sorts.length} sorts`;
  return (
    <>
      <button className={`chip ${sorts.length > 0 ? "active" : ""}`} onClick={a.toggle}>
        <IconSort size={13} /> {label} <IconChevronDown size={10} />
      </button>
      {a.isOpen && <SortMenu anchor={a.anchor} onClose={a.close} dbRef={dbRef} align="start" />}
    </>
  );
}
