// Buffers the keys typed between "New page" and the new page's title being ready (chrome-edge-02),
// so a slow create never writes them into the page that is still open.

const MAX_MS = 5000;

export interface TypeAheadSession {
  /** The page exists: the buffer now belongs to it, and keys are collected until `take`. */
  finish: (pageId: string) => void;
  /** The create failed: the keys are dropped. */
  cancel: () => void;
}

interface Buffer {
  text: string;
  pageId: string | null;
  stop: () => void;
}

let active: Buffer | null = null;

/** Keys aimed at a field the user moved to after the click are theirs. */
function isEditable(target: EventTarget | null): boolean {
  if (target === null) return false;
  if ("isContentEditable" in target && target.isContentEditable === true) return true;
  return "tagName" in target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
}

function onKeyDown(event: KeyboardEvent): void {
  if (active === null || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
  if (isEditable(event.target)) return;
  // Once the page exists, Enter belongs to the focused button or menu item again.
  if (event.key === "Enter" && active.pageId !== null) return;
  if (event.key === "Backspace") active.text = active.text.slice(0, -1);
  else if (event.key === "Enter") active.text += "\n";
  else if (event.key.length === 1) active.text += event.key;
  else return;
  event.preventDefault();
}

/** Starts collecting printable keys, Backspace and Enter (as "\n"); replaces any earlier session. Stops itself after 5s. */
export function startTypeAhead(): TypeAheadSession {
  active?.stop();
  const timer = setTimeout(() => buffer.stop(), MAX_MS);
  const buffer: Buffer = {
    text: "",
    pageId: null,
    stop: () => {
      clearTimeout(timer);
      if (active !== buffer) return;
      active = null;
      window.removeEventListener("keydown", onKeyDown, true);
    },
  };
  active = buffer;
  window.addEventListener("keydown", onKeyDown, true);
  return {
    finish: (pageId) => {
      buffer.pageId = pageId;
    },
    cancel: buffer.stop,
  };
}

/** The keys typed for `pageId`, once; ends the collection. Empty when nothing waits for that page. */
export function take(pageId: string): string {
  if (active === null || active.pageId !== pageId) return "";
  const { text, stop } = active;
  stop();
  return text;
}
