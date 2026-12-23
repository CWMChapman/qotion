import type { ReactNode } from "react";
import type { PropertyDef, PropertyId, RowId } from "@tn/core/contracts";
import { formatValue } from "@tn/core/domain";
import { isComputedPropertyType, parsePropertyDef } from "@tn/core/contracts";
import { PropIcon, ReorderHandle, useAnchor } from "../../../../common/ui/index.ts";
import type { DbRef } from "../../selectors.ts";
import { databaseActions } from "../../store.ts";
import { useDatabase } from "../../useStore.ts";
import { PropertyMenu } from "../property-editor/PropertyMenu.tsx";
import { BoundValue } from "../values/BoundValue.tsx";
import { ValueView } from "../values/ValueView.tsx";

export interface RowPropProps {
  dbRef: DbRef;
  rowId: RowId;
  def: PropertyDef;
  readOnly: boolean;
  /** Where the property sits among the listed ones; null when the order cannot be changed now. */
  order: { index: number; ids: readonly PropertyId[] } | null;
}

/** One property of a row page: a drag handle (when the order can change), its name menu and its value. */
export function RowProp({ dbRef, rowId, def, readOnly, order }: RowPropProps) {
  return (
    <div className="row-prop" data-reorder-row>
      <PropName dbRef={dbRef} def={def} readOnly={readOnly}>
        {order !== null && <ReorderHandle name={def.name} index={order.index} onMove={(to) => moveTo(def.id, order.ids, to)} />}
      </PropName>
      <dd className="row-prop-value prop-value">
        {readOnly && !isComputedPropertyType(def.type) ? (
          <ReadOnlyValue rowId={rowId} def={def} />
        ) : (
          <BoundValue dbRef={dbRef} rowId={rowId} propertyId={def.id} variant="peek" placeholder="Empty" />
        )}
      </dd>
    </div>
  );
}

/** Puts `id` at index `to` of the listed properties: after the one now before that place (null = first). */
function moveTo(id: PropertyId, ids: readonly PropertyId[], to: number): void {
  const others = ids.filter((x) => x !== id);
  void databaseActions.moveProperty(id, to <= 0 ? null : (others[to - 1] ?? null));
}

/** A value of a trashed row: shown, never edited. */
function ReadOnlyValue({ rowId, def }: { rowId: RowId; def: PropertyDef }) {
  const value = useDatabase((s) => s.rows[rowId]?.props[def.id]);
  const parsed = parsePropertyDef(def);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const empty = parsed.type !== "checkbox" && formatValue(parsed, value, { zone }) === "";
  return (
    <div className={`editable v-peek type-${def.type} readonly`}>
      {empty ? <span className="placeholder">Empty</span> : <ValueView def={parsed} value={value} zone={zone} variant="peek" />}
    </div>
  );
}

function PropName({ dbRef, def, readOnly, children }: { dbRef: DbRef; def: PropertyDef; readOnly: boolean; children?: ReactNode }) {
  const anchor = useAnchor();
  // A trashed page must not open the menu: it edits the database's schema.
  if (readOnly) {
    return (
      <dt className="row-prop-name">
        <span className="row-prop-static">
          <PropIcon type={def.type} size={16} />
          <span className="row-prop-label">{def.name}</span>
        </span>
      </dt>
    );
  }
  return (
    <dt className="row-prop-name">
      {children}
      <button type="button" className="row-prop-btn" aria-haspopup="menu" onClick={anchor.toggle}>
        <PropIcon type={def.type} size={16} />
        <span className="row-prop-label">{def.name}</span>
      </button>
      {anchor.isOpen && <PropertyMenu dbRef={dbRef} propertyId={def.id} anchor={anchor.anchor} variant="row" onClose={anchor.close} />}
    </dt>
  );
}
