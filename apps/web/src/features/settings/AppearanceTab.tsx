import type { ReactElement } from "react";
import type { ThemeAccent, ThemeLevel, ThemeMode } from "@tn/core/contracts";
import { useTheme } from "../../common/theme/index.ts";
import { SettingRow } from "./SettingRow.tsx";

const MODES: ReadonlyArray<{ id: ThemeMode; label: string }> = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "system", label: "System" },
];

const ACCENTS: ReadonlyArray<{ id: ThemeAccent; label: string }> = [
  { id: "blue", label: "Blue" },
  { id: "neutral", label: "Neutral" },
  { id: "teal", label: "Teal" },
  { id: "green", label: "Green" },
  { id: "purple", label: "Purple" },
  { id: "orange", label: "Orange" },
  { id: "rose", label: "Rose" },
];

const LEVELS: ReadonlyArray<{ id: ThemeLevel; label: string }> = [
  { id: "l1", label: "Accents only" },
  { id: "l2", label: "Tinted borders" },
  { id: "l3", label: "Tinted surfaces" },
];

/** One choice out of a few: a segmented control on desktop, full-width radio rows on mobile. */
function Segmented<T extends string>({ labelId, options, value, onSelect }: {
  labelId: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onSelect: (id: T) => void;
}): ReactElement {
  return (
    <div className="settings-segmented" role="group" aria-labelledby={labelId}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`appearance__option${value === option.id ? " appearance__option--selected" : ""}`}
          aria-pressed={value === option.id}
          onClick={() => onSelect(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Theme, accent and accent-level controls; every change goes through the theme store. */
export function AppearanceTab(): ReactElement {
  const { prefs, set } = useTheme();

  return (
    <div className="appearance">
      <SettingRow label={<span id="appearance-mode">Theme</span>} description="Light, dark, or follow your system">
        <Segmented labelId="appearance-mode" options={MODES} value={prefs.mode} onSelect={(mode) => set({ mode })} />
      </SettingRow>
      <SettingRow label={<span id="appearance-accent">Accent</span>} description="Used for buttons, links and focus">
        <div className="appearance__swatches" role="group" aria-labelledby="appearance-accent">
          {ACCENTS.map((accent) => (
            <button
              key={accent.id}
              type="button"
              data-accent={accent.id}
              className={`appearance__swatch${prefs.accent === accent.id ? " appearance__swatch--selected" : ""}`}
              aria-label={accent.label}
              aria-pressed={prefs.accent === accent.id}
              title={accent.label}
              onClick={() => set({ accent: accent.id })}
            >
              <span className="appearance__swatch-dot" />
            </button>
          ))}
        </div>
      </SettingRow>
      <SettingRow label={<span id="appearance-level">Level</span>} description="How much the accent tints the interface">
        <Segmented labelId="appearance-level" options={LEVELS} value={prefs.level} onSelect={(level) => set({ level })} />
      </SettingRow>
    </div>
  );
}
