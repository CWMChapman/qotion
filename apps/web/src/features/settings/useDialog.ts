import { useRef, type RefObject } from "react";
import { useFocusTrap } from "../../common/ui/index.ts";

/** The common dialog behaviour: focus the first field on open, trap focus, Escape closes, focus returns on close. */
export function useDialog<T extends HTMLElement>(onClose: () => void): RefObject<T | null> {
  const ref = useRef<T>(null);
  useFocusTrap(ref, { onEscape: onClose });
  return ref;
}
