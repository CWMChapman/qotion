import { useEffect, useRef, useState } from "react";

/** Ignores repeat clicks for a moment, so a double-click on "+" creates one page. */
export function useCooldown(ms = 300): { busy: boolean; run: (action: () => void) => void } {
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = (action: () => void): void => {
    setBusy(true);
    timer.current = setTimeout(() => setBusy(false), ms);
    action();
  };
  return { busy, run };
}
