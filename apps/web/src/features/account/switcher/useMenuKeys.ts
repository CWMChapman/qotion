import { useEffect } from "react";

const POPOVER = ".account-switcher__popover";
const ITEMS = [".account-switcher__logout", ".account-switcher__ws", ".account-switcher__action"]
  .map((selector) => `${selector}:not(:disabled)`)
  .join(",");

/** Global shortcuts that act behind the menu (search, sidebar): the menu gets out of their way. */
function isGlobalShortcut(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && ["k", "p", "\\"].includes(event.key.toLowerCase());
}

function nextIndex(key: string, at: number, count: number): number | null {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return (at + 1) % count;
  if (key === "ArrowUp") return at <= 0 ? count - 1 : at - 1;
  return null;
}

/** Arrow, Home and End focus movement in the workspace menu, and closing it on a global shortcut. */
export function useMenuKeys(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      // Not prevented: the shortcut still reaches its own handler on `window`.
      if (isGlobalShortcut(event)) return close();
      const pop = document.querySelector(POPOVER);
      if (pop === null || !(event.target instanceof Node) || !pop.contains(event.target)) return;
      const items = [...pop.querySelectorAll<HTMLElement>(ITEMS)];
      const to = nextIndex(event.key, items.findIndex((item) => item === event.target), items.length);
      if (to === null) return;
      event.preventDefault();
      items[to]?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);
}
