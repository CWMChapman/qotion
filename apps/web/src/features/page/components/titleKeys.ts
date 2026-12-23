import type { ClipboardEvent, KeyboardEvent } from "react";
import { TITLE_MAX } from "@tn/core/contracts";
import { toastStore } from "../../../common/ui/index.ts";

const EDITOR = '.page-body [contenteditable="true"]';
export const EDITOR_WAIT_MS = 10_000;
/** However long the skeleton stays up, the text is not held out of sight past this. */
export const EDITOR_MAX_WAIT_MS = 60_000;

/**
 * The page's editor once it can take the caret. A phone mounts it hidden until the comments arrive (PageBody.tsx):
 * `focus()` does nothing there, and replayed keys would land back in the title.
 */
function readyEditor(page: Element): HTMLElement | null {
  const editor = page.querySelector<HTMLElement>(EDITOR);
  return editor !== null && getComputedStyle(editor).visibility !== "hidden" ? editor : null;
}

/** `class` too: the hold is lifted by a class change on a wrapper. */
const EDITOR_CHANGES: MutationObserverInit = { childList: true, subtree: true, attributes: true, attributeFilter: ["contenteditable", "class"] };

/** True when ArrowDown has nowhere left to go inside the title. */
function onLastLine(el: HTMLTextAreaElement): boolean {
  const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight);
  const singleLine = !(el.scrollHeight >= lineHeight * 2);
  return singleLine || el.selectionStart === el.value.length;
}

/** Puts the caret at the start of the first body block. */
function focusBodyStart(editor: HTMLElement): void {
  editor.focus();
  const first = editor.querySelector(".bn-inline-content") ?? editor;
  const range = document.createRange();
  range.setStart(first, 0);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  // The editor reads the DOM caret late; keys replayed now must already find it at the start.
  if (hasEditor(editor)) editor.editor.commands.setTextSelection(0);
}

/** The parts of the editor's ProseMirror view used to replay keys; tiptap hangs its editor on the editable element. */
interface EditorView {
  state: { selection: { from: number; to: number }; tr: { insertText(text: string, from: number, to: number): unknown } };
  dispatch(tr: unknown): void;
  someProp(name: string, run: (handler: (...args: unknown[]) => unknown) => unknown): unknown;
}
type EditorElement = HTMLElement & { editor: { view: EditorView; commands: { setTextSelection(position: number): unknown; focus(position: "end"): unknown } } };

const member = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined);
const hasMethods = (value: unknown, ...names: string[]): boolean => names.every((name) => typeof member(value, name) === "function");

/** Every member used below is checked: a changed or missing editor falls back to the DOM instead of throwing mid-replay. */
function hasEditor(element: Element | null): element is EditorElement {
  const editor = member(element, "editor");
  const view = member(editor, "view");
  return (
    hasMethods(view, "someProp", "dispatch") &&
    hasMethods(member(member(view, "state"), "tr"), "insertText") &&
    hasMethods(member(editor, "commands"), "setTextSelection", "focus")
  );
}

/**
 * One key at a time through ProseMirror's own handlers, so Enter and the "# " style shortcuts act as typed.
 * (`execCommand` batches into one late DOM read, which dropped a buffered Enter and the heading after it.)
 */
function replayKeys(view: EditorView, text: string): void {
  for (const char of text) {
    if (char === "\n") {
      const enter = new KeyboardEvent("keydown", { key: "Enter", code: "Enter" });
      // No keymap took it: split the block natively rather than lose the line break.
      if (!view.someProp("handleKeyDown", (handle) => handle(view, enter))) document.execCommand("insertParagraph");
      continue;
    }
    const { from, to } = view.state.selection;
    const insert = (): unknown => view.state.tr.insertText(char, from, to);
    if (view.someProp("handleTextInput", (handle) => handle(view, from, to, char, insert)) !== true) view.dispatch(insert());
  }
}

/** Types into the focused editor the way a keyboard would, so the editor sees ordinary input. */
function typeIntoEditor(text: string): void {
  const focused = document.activeElement;
  if (hasEditor(focused)) {
    replayKeys(focused.editor.view, text);
    return;
  }
  text.split("\n").forEach((line, index) => {
    if (index > 0) document.execCommand("insertParagraph");
    if (line !== "") document.execCommand("insertText", false, line);
  });
}

/** Sets a controlled textarea's value so React's `onChange` runs. */
function appendToTitle(title: HTMLTextAreaElement, text: string): void {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setValue?.call(title, `${title.value}${text}`);
  title.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Keys typed after Enter while the editor is still loading. */
const pending = new WeakMap<HTMLTextAreaElement, Buffer>();

interface Buffer {
  text: string;
  /** The page it was typed on: React reuses the textarea for the next page. */
  pageId: string | undefined;
  stop(): void;
}

function bufferKey(event: KeyboardEvent<HTMLTextAreaElement>, buffer: Buffer): void {
  const { key } = event;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (key === "Backspace") buffer.text = [...buffer.text].slice(0, -1).join("");
  else if (key === "Enter") buffer.text += "\n";
  else if ([...key].length === 1) buffer.text += key;
  else return;
  event.preventDefault();
}

/**
 * Runs `leave` before the app moves to another page. The Navigation API fires ahead of the router, while the title and
 * the store still belong to this page; `popstate` is the fallback and can be too late (the text is then dropped).
 */
function onLeavingPage(leave: () => void): () => void {
  const navigation: unknown = Reflect.get(window, "navigation");
  if (!(navigation instanceof EventTarget)) {
    window.addEventListener("popstate", leave);
    return () => window.removeEventListener("popstate", leave);
  }
  const onNavigate = (event: Event): void => {
    const url = member(member(event, "destination"), "url");
    if (typeof url === "string" && new URL(url).pathname !== window.location.pathname) leave();
  };
  navigation.addEventListener("navigate", onNavigate);
  return () => navigation.removeEventListener("navigate", onNavigate);
}

/**
 * Holds the typed text until the editor appears; gives it back to the title if the user returns to it, goes back or
 * forward, or no editor is coming. It never reaches another page.
 */
function waitForEditor(title: HTMLTextAreaElement, page: Element, insertText: (text: string) => void): void {
  const stop = (): void => {
    pending.delete(title);
    observer.disconnect();
    clearTimeout(timer);
    title.removeEventListener("blur", onBlur);
    title.removeEventListener("pointerdown", giveBack);
    stopWatchingLeave();
  };
  const buffer: Buffer = { text: "", pageId: title.dataset["pageId"], stop };
  pending.set(title, buffer);
  const samePage = (): boolean => title.isConnected && title.dataset["pageId"] === buffer.pageId;
  const giveBack = (): void => {
    stop();
    if (buffer.text !== "" && samePage()) appendToTitle(title, buffer.text);
  };
  // A blur that leaves the title focused is the window's (app switch), not the user leaving the title.
  const onBlur = (): void => {
    if (document.activeElement !== title) giveBack();
  };
  // A slow load is not a missing editor: wait on while the page still shows it loading, saying so.
  let waited = 0;
  const expire = (): void => {
    waited += EDITOR_WAIT_MS;
    if (waited >= EDITOR_MAX_WAIT_MS || page.querySelector(".editor-skeleton") === null) return giveBack();
    if (waited === EDITOR_WAIT_MS) toastStore.show({ message: "The editor is still loading. Your typing is kept." });
    timer = setTimeout(expire, EDITOR_WAIT_MS);
  };
  const observer = new MutationObserver(() => {
    if (!samePage()) return stop();
    const editor = readyEditor(page);
    if (editor === null) return;
    stop();
    focusBodyStart(editor);
    if (buffer.text !== "") insertText(buffer.text);
  });
  let timer = setTimeout(expire, EDITOR_WAIT_MS);
  observer.observe(page, { ...EDITOR_CHANGES, attributeFilter: [...(EDITOR_CHANGES.attributeFilter ?? []), "data-page-id"] });
  title.addEventListener("blur", onBlur);
  title.addEventListener("pointerdown", giveBack);
  const stopWatchingLeave = onLeavingPage(giveBack);
}

function leavesTitle(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  if (event.key === "Enter") return true;
  const plain = !event.shiftKey && !event.metaKey && !event.altKey && !event.ctrlKey;
  return event.key === "ArrowDown" && plain && onLastLine(event.currentTarget);
}

/** Enter (and ArrowDown on the last line) moves from the title into the body; the title never takes a newline. */
export function handleTitleKeyDown(
  event: KeyboardEvent<HTMLTextAreaElement>,
  insertText: (text: string) => void = typeIntoEditor,
): void {
  if (event.nativeEvent.isComposing) return;
  const title = event.currentTarget;
  const buffer = pending.get(title);
  if (buffer !== undefined) {
    if (buffer.pageId === title.dataset["pageId"]) return bufferKey(event, buffer);
    buffer.stop();
  }
  if (!leavesTitle(event)) return;
  event.preventDefault();
  const page = title.closest(".page");
  if (page === null) return;
  const editor = readyEditor(page);
  if (editor !== null) focusBodyStart(editor);
  else if (event.key === "Enter" && !title.readOnly) waitForEditor(title, page, insertText);
}

/** The caret at the end of the body of this title's page, once its editor is there. */
export function focusBodyEnd(title: HTMLTextAreaElement): void {
  const page = title.closest(".page");
  if (page === null) return;
  const focus = (): boolean => {
    const editor = readyEditor(page);
    if (editor === null) return false;
    editor.focus();
    if (hasEditor(editor)) editor.editor.commands.focus("end");
    return true;
  };
  if (focus()) return;
  const from = document.activeElement;
  const observer = new MutationObserver(() => {
    // Whoever the user has focused in the meantime keeps the caret.
    if (document.activeElement !== from && document.activeElement !== document.body) stop();
    else if (focus()) stop();
  });
  const timer = setTimeout(() => stop(), EDITOR_WAIT_MS);
  const stop = (): void => {
    observer.disconnect();
    clearTimeout(timer);
  };
  observer.observe(page, EDITOR_CHANGES);
}

/**
 * Keys typed before this title existed ("New page"): the first line is the title; an Enter in them moves to the
 * body with the rest, as if it had been typed here.
 */
export function applyTypedAhead(title: HTMLTextAreaElement, typed: string): void {
  const [head = "", ...rest] = typed.split("\n");
  if (head !== "") appendToTitle(title, head);
  const page = title.closest(".page");
  if (rest.length === 0 || page === null) return;
  const body = rest.join("\n");
  const editor = readyEditor(page);
  if (editor === null) {
    waitForEditor(title, page, typeIntoEditor);
    const buffer = pending.get(title);
    if (buffer !== undefined) buffer.text = body;
    return;
  }
  focusBodyStart(editor);
  if (body !== "") typeIntoEditor(body);
}

/** The title is one line: each run of line breaks becomes one space. */
export function singleLine(text: string): string {
  return text.replace(/(?:\r\n|\r|\n)+/g, " ");
}

/**
 * A paste with line breaks, or past the limit, is inserted here: `maxLength` would otherwise cut the raw
 * clipboard text silently. A truncated paste says why the rest is gone.
 */
export function handleTitlePaste(event: ClipboardEvent<HTMLTextAreaElement>, onChange: (title: string) => void): void {
  const title = event.currentTarget;
  const raw = event.clipboardData.getData("text/plain");
  const text = singleLine(raw);
  const { selectionStart, selectionEnd } = title;
  const room = TITLE_MAX - (title.value.length - (selectionEnd - selectionStart));
  const truncated = text.length > room;
  if (title.readOnly || (!truncated && !/[\r\n]/.test(raw))) return;
  event.preventDefault();
  // Never leave half of a surrogate pair at the cut.
  const fits = truncated ? text.slice(0, Math.max(0, room)).replace(/[\uD800-\uDBFF]$/, "") : text;
  title.setRangeText(fits, selectionStart, selectionEnd, "end");
  onChange(title.value);
  if (truncated) toastStore.show({ message: `Titles can be up to ${TITLE_MAX.toLocaleString("en-US")} characters` });
}
