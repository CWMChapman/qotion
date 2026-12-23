import { useRef, type RefObject } from "react";
import { useIsMobile } from "../layout/useIsMobile.ts";
import { useFocusTrap } from "./useFocusTrap.ts";

/** Focus behaviour of a form dialog that is a bottom sheet on mobile, where no field is focused on open. */
export function useSheetDialog(
  onEscape: () => void,
  initialFocus?: RefObject<HTMLElement | null>,
): { mobile: boolean; dialogRef: RefObject<HTMLDivElement | null> } {
  const mobile = useIsMobile();
  const dialogRef = useRef<HTMLDivElement>(null);
  // The dialog itself takes focus on mobile, so the keyboard stays down.
  useFocusTrap(dialogRef, { onEscape, initialFocus: mobile ? dialogRef : initialFocus });
  return { mobile, dialogRef };
}
