import type { SelectOption } from "@tn/core/contracts";
import { IconClose } from "../../../../common/ui/index.ts";
import "./Pill.css";

export interface PillProps {
  option: Pick<SelectOption, "name" | "color">;
  onRemove?: () => void;
}

/** A select option rendered as a coloured label. Colour comes from `.pill--<color>` tokens, never inline styles. */
export function Pill({ option, onRemove }: PillProps) {
  return (
    <span className={`pill pill--${option.color}`}>
      <span className="pill-text">{option.name}</span>
      {onRemove && (
        <button type="button" className="pill-x" onClick={onRemove} aria-label={`Remove ${option.name}`}>
          <IconClose size={10} />
        </button>
      )}
    </span>
  );
}
