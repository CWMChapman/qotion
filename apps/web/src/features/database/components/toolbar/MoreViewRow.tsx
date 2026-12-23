import type { View } from "@tn/core/contracts";
import { CheckMark, IconMore, MenuItem, ReorderHandle, ViewIcon, reorderKeyTarget, reorderRows } from "../../../../common/ui/index.ts";

export interface MoreViewRowProps {
  view: View;
  current: boolean;
  expanded: boolean;
  reorder?: { index: number; onMove: (to: number) => void };
  onSelect: () => void;
  onActions: (anchor: HTMLElement) => void;
}

/** One view row inside "N more…", with optional drag handle and Alt+Up/Down keyboard reorder. */
export function MoreViewRow({ view, current, expanded, reorder, onSelect, onActions }: MoreViewRowProps) {
  return (
    <div
      className="view-more-row"
      data-reorder-row={reorder !== undefined ? "" : undefined}
      onKeyDownCapture={(e) => {
        if (reorder === undefined) return;
        const to = reorderKeyTarget(e, reorder.index);
        if (to === null) return;
        e.preventDefault();
        e.stopPropagation();
        const row = e.currentTarget;
        if (to < 0 || to >= reorderRows(row).length) return;
        const target = e.target instanceof HTMLElement ? e.target : null;
        reorder.onMove(to);
        requestAnimationFrame(() => {
          const next = target?.isConnected === true ? target : row.querySelector<HTMLElement>("[role=menuitem]");
          if (next !== null && document.activeElement !== next) next.focus();
        });
      }}
    >
      {reorder !== undefined && <ReorderHandle name={view.config.name} index={reorder.index} onMove={reorder.onMove} />}
      <MenuItem onSelect={onSelect}>
        <ViewIcon type={view.config.type} size={16} /> {view.config.name}
        {current && (
          <span className="menu-check" role="img" aria-label="Current view">
            <CheckMark size={12} />
          </span>
        )}
      </MenuItem>
      <button type="button" className="icon-btn view-more-actions" aria-label={`Actions for ${view.config.name}`} aria-expanded={expanded} onClick={(e) => onActions(e.currentTarget)}>
        <IconMore size={14} />
      </button>
    </div>
  );
}
