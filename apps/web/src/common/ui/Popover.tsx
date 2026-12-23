import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactElement, ReactNode, SyntheticEvent } from "react";
import { usePopoverDismiss, usePopoverPlacement } from "./popoverHooks.ts";
import { Sheet } from "./Sheet.tsx";
import { useSheetMode, useSheetStack } from "./SheetStack.tsx";
import "./Popover.css";

export interface AnchorPoint {
  x: number;
  y: number;
  /** Of a line to keep clear of: the menu goes below it or above it. */
  height?: number;
}

interface PopoverProps {
  anchor: HTMLElement | null;
  point?: AnchorPoint | null;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  align?: "start" | "end";
  /** `side`: beside the anchor, to its right or else its left (a submenu). */
  placement?: "below" | "over" | "side";
  className?: string;
  mobile?: "sheet" | "anchored";
  /** The pushed panel's header, when the anchor's text is not it. */
  title?: string;
}

/**
 * Notion-style floating menu anchored below an element (or at a pointer position); closes on outside click or Escape.
 * `placement="over"` lays it on top of the anchor, at least as wide, for in-place editors.
 *
 * On a phone it is a bottom sheet (`mobile="sheet"`, the default), or a pushed panel when opened from a sheet.
 * `mobile="anchored"` keeps the desktop placement, without a scrim. Call sites:
 *
 * | Call site | Mobile | Why or when |
 * |---|---|---|
 * | OfflineIndicator | anchored | Info bubble. |
 * | TextEditor (cell or value) | sheet | Gets a Done button later. |
 * | CalendarView "+N" | sheet | Replaced by the agenda later. |
 * | OptionMenu, Filter/Sort/Group pickers, PropertyMenu type list, ViewSettings and PageMenu sub-menus | pushed panel | Opened from a sheet. |
 * | All other sites | sheet | |
 */
export function Popover(props: PopoverProps): ReactElement {
  const sheet = useSheetMode();
  return sheet && props.mobile !== "anchored" ? <SheetPopover {...props} /> : <AnchoredPopover {...props} />;
}

const FIELD = "input:not([type='checkbox'], [type='radio']), textarea";
const CHOICES = ".menu-item, [role='menuitem'], .dp-grid";

/**
 * A field autofocused beside a list would raise the keyboard over it. Waits for the content's own focus effects.
 * `data-hardware-keyboard` keeps the focus: the field's menu was opened by a physical keyboard's shortcut.
 */
function keepKeyboardDown(node: HTMLElement | null): void {
  if (node === null) return;
  window.setTimeout(() => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && node.contains(focused) && focused.matches(FIELD) && !focused.matches("[data-hardware-keyboard]") && node.querySelector(CHOICES) !== null) focused.blur();
  }, 0);
}

/** What was tapped to open a panel, as its header title. */
function labelOf(anchor: HTMLElement | null): string | undefined {
  return anchor?.textContent?.trim() || (anchor?.getAttribute("aria-label") ?? undefined);
}

function SheetPopover({ anchor, onClose, children, className = "", title: given }: PopoverProps): ReactElement {
  const nested = useSheetStack() !== null;
  const [title] = useState(() => (nested ? (given ?? labelOf(anchor)) : undefined));
  return (
    <Sheet open variant="bottom" onClose={onClose} title={title}>
      <div
        ref={keepKeyboardDown}
        className={`popover popover--sheet ${className}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </Sheet>
  );
}

function AnchoredPopover({ anchor, point = null, onClose, children, width = 260, align = "start", placement = "below", className = "" }: PopoverProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  usePopoverPlacement(ref, { anchor, point, onClose }, { width, align, placement });
  usePopoverDismiss(ref, { anchor, point, onClose });

  return createPortal(
    <div
      ref={ref}
      className={`popover ${className}`}
      style={{ top: -9999, left: -9999 }}
      onMouseDown={(e) => e.stopPropagation()}
      // Portals bubble through the React tree; keep clicks from reaching the anchor's handlers.
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Tracks a popover's anchor element; `open(e)` from an onClick, `close()` to dismiss. */
export function useAnchor() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return {
    anchor,
    isOpen: anchor !== null,
    open: (e: SyntheticEvent<HTMLElement>) => setAnchor(e.currentTarget),
    toggle: (e: SyntheticEvent<HTMLElement>) => {
      const target = e.currentTarget;
      setAnchor((current) => (current === null ? target : null));
    },
    /** Opens on an element without an event, for a menu another control asked for. */
    openAt: setAnchor,
    close: () => setAnchor(null),
  };
}
