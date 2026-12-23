import type { ReactElement } from "react";
import "./Skeleton.css";

const WIDTHS = ["92%", "78%", "85%", "56%"] as const;

/**
 * Placeholder bars in the column of the content they stand for. They take their space at once and only become
 * visible after a short delay, so a fast load shows nothing and a slow one does not move anything.
 */
export function Skeleton({ label, className }: { label: string; className?: string }): ReactElement {
  return (
    <div className={className === undefined ? "skeleton" : `skeleton ${className}`} role="status" aria-label={label}>
      {WIDTHS.map((width) => (
        <div key={width} className="skeleton__line" style={{ width }} />
      ))}
    </div>
  );
}
