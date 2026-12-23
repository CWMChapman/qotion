// The only place that touches `navigator.clipboard`: it is undefined on insecure origins (plain http on a tailnet
// or LAN address), where `execCommand("copy")` still works from a user gesture.
import { toastStore } from "../ui/index.ts";

/** Copies through a `copy` event, without moving focus (so menus, dialogs and focus traps are left alone). */
function copyByCommand(text: string): boolean {
  if (typeof document.execCommand !== "function") return false;
  let written = false;
  const write = (event: ClipboardEvent): void => {
    if (event.clipboardData === null) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    event.stopImmediatePropagation();
    written = true;
  };
  // Some browsers (iOS Safari) only copy while something is selected.
  const probe = document.createElement("span");
  probe.textContent = text;
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:fixed;top:0;left:0;opacity:0;white-space:pre;user-select:text;-webkit-user-select:text";
  document.body.append(probe);
  const selection = window.getSelection();
  const saved = selection === null ? [] : Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  const range = document.createRange();
  range.selectNodeContents(probe);
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.addEventListener("copy", write, true);
  try {
    return document.execCommand("copy") && written;
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", write, true);
    selection?.removeAllRanges();
    for (const previous of saved) selection?.addRange(previous);
    probe.remove();
  }
}

/** Resolves false when the text could not be copied; the caller says so. */
export async function copyText(text: string): Promise<boolean> {
  // No await before the fallback: it needs the click or key press that is still being handled.
  if (navigator.clipboard === undefined) return copyByCommand(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyByCommand(text);
  }
}

/** Copies a link and toasts the outcome (at once when there is no clipboard to wait for). */
export function copyLinkWithToast(url: string, failure = "Couldn't copy the link"): Promise<void> {
  const report = (copied: boolean): void => void toastStore.show({ message: copied ? "Link copied" : failure });
  if (navigator.clipboard !== undefined) return copyText(url).then(report);
  report(copyByCommand(url));
  return Promise.resolve();
}
