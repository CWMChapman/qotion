// The row under a table: "Count N" under the title, and a "Calculate" menu under every column (Notion).
import { type PropertyDefParsed, PropertyId, ViewCalculation, type ViewConfigParsed, type ViewId } from "@tn/core/contracts";
import { type QueryRow, getValue, richTextFromPlain } from "@tn/core/domain";
import { Menu, MenuItem, Popover, useAnchor } from "../../../../common/ui/index.ts";
import { queryContext } from "../../queryContext.ts";
import { databaseActions } from "../../store.ts";
import type { ViewRendererProps } from "../view-body/types.ts";
import { CALC_LABELS, calculate, calculationsFor } from "./calc.ts";
import "./TableFooter.css";

export interface TableFooterProps {
  viewId: ViewId;
  config: ViewConfigParsed;
  schema: ViewRendererProps["schema"];
  rows: readonly QueryRow[];
  cols: readonly PropertyDefParsed[];
  widths: readonly number[];
}

/** The saved choices; a column with an unreadable one reads as "None". */
function savedCalculations(view: ViewConfigParsed): Record<PropertyId, ViewCalculation> {
  const out: Record<PropertyId, ViewCalculation> = {};
  const raw = view["calculations"];
  if (typeof raw !== "object" || raw === null) return out;
  for (const [key, value] of Object.entries(raw)) {
    const id = PropertyId.safeParse(key);
    const kind = ViewCalculation.safeParse(value);
    if (id.success && kind.success) out[id.data] = kind.data;
  }
  return out;
}

export function TableFooter({ viewId, config, schema, rows, cols, widths }: TableFooterProps) {
  const saved = savedCalculations(config);
  const zone = queryContext().zone;
  return (
    <div className="t-count t-foot">
      {cols.map((def, index) => {
        const kind = calculationsFor(def).find((k) => k === saved[def.id]);
        const values = kind === undefined ? [] : rows.map((row) => (def.type === "title" ? (row.props[def.id] ?? richTextFromPlain("")) : getValue(row, def.id, schema)));
        const result = kind === undefined ? null : { label: CALC_LABELS[kind], value: calculate(kind, def, { values, zone }) };
        return <FooterCell key={def.id} viewId={viewId} def={def} width={widths[index] ?? 0} result={result} count={def.type === "title" ? rows.length : null} />;
      })}
    </div>
  );
}

interface FooterCellProps {
  viewId: ViewId;
  def: PropertyDefParsed;
  width: number;
  result: { label: string; value: string } | null;
  /** The title column shows the row count until a calculation is picked. */
  count: number | null;
}

function FooterCell({ viewId, def, width, result, count }: FooterCellProps) {
  const anchor = useAnchor();
  const pick = (kind: ViewCalculation | null) => () => {
    anchor.close();
    databaseActions.updateView(viewId, (view) => {
      const all = savedCalculations(view);
      if (kind === null) delete all[def.id];
      else all[def.id] = kind;
      return { ...view, calculations: all };
    });
  };
  const shown = result ?? (count === null ? null : { label: "Count", value: String(count) });
  return (
    <div className="t-foot-cell" style={{ width }}>
      <button type="button" className={`t-calc${shown === null ? " is-empty" : ""}`} aria-label={`Calculate ${def.name}`} aria-haspopup="menu" onClick={anchor.toggle}>
        {shown === null ? "Calculate" : (
          <>
            <span className="muted">{shown.label}</span> {shown.value}
          </>
        )}
      </button>
      {anchor.isOpen && (
        <Popover anchor={anchor.anchor} onClose={anchor.close} width={200}>
          <Menu>
            <MenuItem onSelect={pick(null)}>None</MenuItem>
            {calculationsFor(def).map((kind) => (
              <MenuItem key={kind} onSelect={pick(kind)}>
                {CALC_LABELS[kind]}
              </MenuItem>
            ))}
          </Menu>
        </Popover>
      )}
    </div>
  );
}
