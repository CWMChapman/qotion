import { useEffect, useRef } from "react";

export interface MenuShortcuts {
  /** Cmd/Ctrl+D. */
  d: () => void;
  /** Cmd/Ctrl+Shift+R, +P and +Enter. */
  r: () => void;
  p: () => void;
  enter: () => void;
}

/** The shortcuts the page menu shows as hints, live only while it is open. */
export function useMenuShortcuts(open: boolean, actions: MenuShortcuts): void {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const action = event.shiftKey ? (key === "r" || key === "p" || key === "enter" ? key : null) : key === "d" ? key : null;
      if (action === null) return;
      event.preventDefault();
      latest.current[action]();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);
}
