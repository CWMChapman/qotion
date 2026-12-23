import { useRef } from "react";
import type { ReactElement } from "react";
import { TITLE_MAX } from "@tn/core/contracts";
import { useIsMobile } from "../../common/layout/useIsMobile.ts";
import { IconChevronDown, IconChevronRight, IconMore, IconPlus } from "../../common/ui/index.ts";
import { useCooldown } from "./useCooldown.ts";

/** A page row's chevron. With nothing inside there is none, only its slot, which a wide touch screen needs to line icons up. */
export function TreeToggle({ title, shown, open, onToggle }: { title: string; shown: boolean; open: boolean; onToggle: () => void }): ReactElement {
  if (!shown) return <span className="sb-toggle sb-view-spacer" aria-hidden />;
  return (
    <button type="button" className="sb-toggle clickable" aria-expanded={open} aria-label={open ? `Collapse ${title}` : `Expand ${title}`} onClick={onToggle}>
      {open ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
    </button>
  );
}

export function TreeRowActions({
  label,
  isDatabase,
  menuOpen,
  current,
  onToggleMenu,
  onAddSubpage,
}: {
  label: string;
  isDatabase: boolean;
  menuOpen: boolean;
  /** This row is the open page; a phone shows "+" there only. */
  current: boolean;
  onToggleMenu: (el: HTMLElement) => void;
  onAddSubpage: () => void;
}): ReactElement {
  const cooldown = useCooldown();
  const mobile = useIsMobile();
  const addLabel = isDatabase ? `New row in ${label}` : `Add sub-page in ${label}`;
  return (
    <div className={menuOpen ? "sb-row-actions open" : "sb-row-actions"}>
      {(!mobile || current) && (
        <button
          type="button"
          className="icon-btn"
          title={addLabel}
          aria-label={addLabel}
          disabled={cooldown.busy}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            cooldown.run(onAddSubpage);
          }}
        >
          <IconPlus size={14} />
        </button>
      )}
      <button
        type="button"
        className="icon-btn"
        title={`Actions for ${label}`}
        aria-label={`Actions for ${label}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onToggleMenu(event.currentTarget);
        }}
      >
        <IconMore size={14} />
      </button>
    </div>
  );
}

export function TreeRenameInput({
  title,
  label = "Rename page",
  onCommit,
  onCancel,
  onKeyExit,
}: {
  title: string;
  label?: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
  /** Enter or Escape ended the rename (not a click elsewhere). */
  onKeyExit?: () => void;
}): ReactElement {
  const cancelled = useRef(false);
  return (
    <input
      className="sb-rename"
      aria-label={label}
      defaultValue={title}
      autoFocus
      enterKeyHint="done"
      maxLength={TITLE_MAX}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => {
        if (cancelled.current) {
          cancelled.current = false;
          onCancel();
          return;
        }
        onCommit(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        // These keys end an IME composition; they are not for the rename (or anything around it).
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          event.stopPropagation();
          return;
        }
        cancelled.current = event.key === "Escape";
        onKeyExit?.();
        event.currentTarget.blur();
      }}
    />
  );
}
