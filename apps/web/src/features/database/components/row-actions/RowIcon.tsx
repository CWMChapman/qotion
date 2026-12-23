import type { RowId } from "@tn/core/contracts";
import { IconPage } from "../../../../common/ui/index.ts";
import { useDatabase } from "../../useStore.ts";
import "./RowIcon.css";

/** Before a row title: the row page's emoji, else the document glyph (also while the row is still being made). */
export function RowIcon({ rowId }: { rowId?: RowId }) {
  const icon = useDatabase((s) => (rowId === undefined ? undefined : s.rows[rowId]?.icon));
  if (icon === undefined) return <IconPage size={14} className="row-icon" />;
  return (
    <span className="row-icon row-icon--emoji" aria-hidden="true">
      {icon}
    </span>
  );
}
