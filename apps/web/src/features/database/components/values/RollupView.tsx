import { type PropertyDefParsed } from "@tn/core/contracts";
import { formatValue, isRollupValue } from "@tn/core/domain";

/** Items a card shows before "+N". */
const CARD_ITEMS = 3;

/** A computed rollup: a number, a date, or the listed values; nothing when it cannot be computed. */
export function RollupView({ def, value, zone, card }: { def: PropertyDefParsed; value: unknown; zone: string; card: boolean }) {
  if (card && isRollupValue(value) && value.kind === "list" && value.items.length > CARD_ITEMS) {
    return <span className="text-value">{`${value.items.slice(0, CARD_ITEMS).join(", ")} +${value.items.length - CARD_ITEMS}`}</span>;
  }
  const text = formatValue(def, value, { zone });
  if (!text) return null;
  const kind = isRollupValue(value) ? value.kind : "list";
  return <span className={kind === "number" ? "number-text" : kind === "date" ? "date-text" : "text-value"}>{text}</span>;
}
