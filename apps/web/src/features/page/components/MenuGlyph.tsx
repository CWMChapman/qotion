import type { ReactElement } from "react";

const PATHS = {
  restore: "M3 8a5 5 0 1 0 1.5-3.5M3 2.5v3h3",
  smallText: "M2 5h8M6 5v8M10 9h4M12 9v4",
  fullWidth: "M2 3v10M14 3v10M4.5 8h7M6.5 6l-2 2 2 2M9.5 6l2 2-2 2",
  activity: "M8 4.5V8l2.5 1.5M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z",
} as const;

/** Page-menu icons that common/ui does not have. */
export function MenuGlyph({ name }: { name: keyof typeof PATHS }): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
