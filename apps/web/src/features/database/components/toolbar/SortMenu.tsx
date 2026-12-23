import type { ViewConfigParsed } from "@tn/core/contracts";
import { useMemo } from "react";
import { IconClose, IconPlus, Popover } from "../../../../common/ui/index.ts";
import { type DbRef, databaseActions, databaseSelectors } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { useDefs, useLiveViewConfig } from "./hooks.ts";
import { Picker } from "./Picker.tsx";
import { propertyOptions } from "./propertyOptions.tsx";
import "./SortMenu.css";

const DIRECTIONS = ["ascending", "descending"] as const;
const DIRECTION_OPTIONS = [
  { value: "ascending", label: "Ascending" },
  { value: "descending", label: "Descending" },
];
type SortParsed = ViewConfigParsed["sorts"][number];

export interface SortMenuProps {
  anchor: HTMLElement | null;
  onClose: () => void;
  dbRef: DbRef;
  /** Edge of the anchor the popover lines up with: the toolbar icon uses its end, the chip its start. */
  align?: "start" | "end";
}

export function SortMenu({ anchor, onClose, dbRef, align = "end" }: SortMenuProps) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={360} align={align}>
      <SortRules dbRef={dbRef} />
    </Popover>
  );
}

/** Sort rules of a view: one row per sort (property, direction, order), plus add and delete. Each change saves the view. */
export function SortRules({ dbRef }: { dbRef: DbRef }) {
  const sorts = useLiveViewConfig(dbRef)?.sorts ?? [];
  const schema = useDatabase((s) => databaseSelectors.schema(s, dbRef.collectionId));
  const defs = useDefs(dbRef.collectionId);
  const properties = useMemo(() => defs.filter((d) => d.type !== "unknown"), [defs]);
  // Sorts on a deleted property are hidden, but kept: undoing the delete brings them back.
  const commit = (next: SortParsed[]) =>
    databaseActions.updateView(dbRef.viewId, (c) => ({ ...c, sorts: [...next, ...c.sorts.filter((s) => !schema.has(s.propertyId))] }));
  const patchAt = (index: number, patch: Partial<SortParsed>) => commit(sorts.map((s, j) => (j === index ? { ...s, ...patch } : s)));
  const move = (index: number, by: number) => {
    const next = [...sorts];
    const [moved] = next.splice(index, 1);
    if (moved !== undefined) next.splice(index + by, 0, moved);
    commit(next);
  };
  const [firstProperty] = properties;

  return (
      <div className="sort-menu">
        {sorts.map((s, i) => (
          <div key={i} className="sort-row">
            <Picker
              label="Sort property"
              value={s.propertyId}
              options={propertyOptions(properties)}
              onPick={(id) => {
                const def = properties.find((p) => p.id === id);
                if (def !== undefined) patchAt(i, { propertyId: def.id });
              }}
            />
            <Picker
              label="Sort direction"
              value={s.direction}
              options={DIRECTION_OPTIONS}
              onPick={(x) => {
                const direction = DIRECTIONS.find((d) => d === x);
                if (direction !== undefined) patchAt(i, { direction });
              }}
            />
            <button className="icon-btn" aria-label="Move sort up" disabled={i === 0} onClick={() => move(i, -1)}>
              ↑
            </button>
            <button className="icon-btn" aria-label="Move sort down" disabled={i === sorts.length - 1} onClick={() => move(i, 1)}>
              ↓
            </button>
            <button className="icon-btn" aria-label="Remove sort" onClick={() => commit(sorts.filter((_, j) => j !== i))}>
              <IconClose size={12} />
            </button>
          </div>
        ))}
        {sorts.length === 0 && <div className="menu-empty">No sorts applied to this view</div>}
        <div className="menu-sep" />
        {firstProperty !== undefined && (
          <button type="button" className="menu-item" onClick={() => commit([...sorts, { propertyId: firstProperty.id, direction: "ascending" }])}>
            <IconPlus size={14} /> Add sort
          </button>
        )}
        {sorts.length > 0 && (
          <button type="button" className="menu-item danger" onClick={() => commit([])}>
            <IconClose size={12} /> Delete sort
          </button>
        )}
      </div>
  );
}
