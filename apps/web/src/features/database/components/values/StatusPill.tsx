import type { SelectOption } from "@tn/core/contracts";
import "./Pill.css";

/** A status option: a pill with a coloured dot. */
export function StatusPill({ option }: { option: Pick<SelectOption, "name" | "color"> }) {
  return (
    <span className={`pill status-pill pill--${option.color}`}>
      <span className={`status-dot status-dot--${option.color}`} />
      <span className="pill-text">{option.name}</span>
    </span>
  );
}
