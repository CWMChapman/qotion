import { useEffect, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import "./Menu.css";

interface MenuProps {
  children: ReactNode;
  className?: string;
}

const ITEMS = "[role='menuitem']:not(:disabled), [role='menuitemradio']:not(:disabled)";

/** Index to move to for a navigation key, or null when the key is not one. */
function nextIndex({ key, shiftKey }: { key: string; shiftKey: boolean }, at: number, count: number): number | null {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown" || (key === "Tab" && !shiftKey)) return (at + 1) % count;
  if (key === "ArrowUp" || (key === "Tab" && shiftKey)) return (at - 1 + count) % count;
  return null;
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
  const at = items.findIndex((item) => item === event.target);
  // Other controls inside a menu (a rename input) keep their own keys.
  if (at === -1) return;
  const to = nextIndex(event, at, items.length);
  if (to !== null) {
    event.preventDefault();
    items[to]?.focus();
  }
  // Menus are portaled: keep their keys (Enter and Space included) from handlers of the trigger's ancestors.
  if (to !== null || event.key === "Enter" || event.key === " ") event.stopPropagation();
}

/**
 * Menu list rendered inside a Popover; items and separators share the prototype `.menu-*` styles.
 * Focuses the first item on open (not on touch); arrows, Home, End and Tab move between items.
 */
export function Menu({ children, className }: MenuProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const menu = ref.current;
    if (menu === null) return;
    // An autofocused field beside or inside the menu wins.
    if ((menu.closest(".popover") ?? menu).contains(document.activeElement)) return;
    // A touch open must not leave a focus highlight on the first row.
    if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) return;
    menu.querySelector<HTMLElement>(ITEMS)?.focus({ preventScroll: true });
  }, []);

  return (
    <div ref={ref} className={className === undefined ? "menu" : `menu ${className}`} role="menu" onKeyDown={moveFocus}>
      {children}
    </div>
  );
}

interface MenuItemProps {
  children: ReactNode;
  onSelect?: () => void;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
  /** Makes the item one choice of a radio group. */
  checked?: boolean;
}

export function MenuItem({ children, onSelect, active = false, danger = false, disabled = false, className, checked }: MenuItemProps): ReactElement {
  const classes = ["menu-item"];
  if (active) classes.push("active");
  if (danger) classes.push("danger");
  if (className !== undefined) classes.push(className);
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      className={classes.join(" ")} disabled={disabled} onClick={onSelect}>
      {children}
    </button>
  );
}

export function MenuSeparator(): ReactElement {
  return <div className="menu-sep" role="separator" />;
}
