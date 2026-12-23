// The touch colour picker: BlockNote's palette as 44px swatches. It sits in a sheet, outside the editor.
import type { ReactElement } from "react";
import { useTheme } from "../../common/theme/index.ts";

const COLORS = ["default", "gray", "brown", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;

export type ColorKind = "text" | "background";

export interface ColorGridProps {
  /** The current colours, "default" when none. */
  text: string;
  background: string;
  onPick: (kind: ColorKind, color: string) => void;
}

export function ColorGrid({ text, background, onPick }: ColorGridProps): ReactElement {
  const { mode } = useTheme();
  const section = (kind: ColorKind, heading: string, current: string): ReactElement => (
    <>
      <div className="menu-heading">{heading}</div>
      <div className="color-grid__row">
        {COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="color-grid__swatch"
            aria-label={`${heading}: ${color}`}
            aria-pressed={color === current}
            onClick={() => onPick(kind, color)}
          >
            <span className="color-grid__chip" {...{ [`data-${kind}-color`]: color }}>
              A
            </span>
          </button>
        ))}
      </div>
    </>
  );
  return (
    // `bn-root` with the scheme carries BlockNote's highlight colours into the portal.
    <div className="color-grid bn-root" data-color-scheme={mode}>
      {section("text", "Text color", text)}
      {section("background", "Background color", background)}
    </div>
  );
}
