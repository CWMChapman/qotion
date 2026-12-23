// Keys and clicks at the edges of the editor surface: Escape, leaving the body for the title, clicking below.
import { createExtension, type BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";
import { barScrollMarginPlugin } from "./barScrollMargin.ts";
import { pasteFilesPlugin } from "./pasteFiles.ts";
import { remoteCaretPlugin } from "./remoteCaret.ts";
import type { EditorSchema } from "./schema.ts";
import { undoGroupsPlugin } from "./undoGroups.ts";

type Editor = BlockNoteEditor<EditorSchema["blockSchema"], EditorSchema["inlineContentSchema"], EditorSchema["styleSchema"]>;

const TITLE = "textarea.page-title, textarea.peek-title";
const INTERACTIVE = "button, a, input, textarea, select, label, aside, [role], [contenteditable]";

/** Focuses the end of the title above this editor; false when there is none to go to. */
function focusTitle(dom: Element): boolean {
  const title = dom.closest(".page-inner, .peek")?.querySelector<HTMLTextAreaElement>(TITLE);
  if (title === null || title === undefined || title.disabled || title.readOnly) return false;
  title.focus();
  title.setSelectionRange(title.value.length, title.value.length);
  return true;
}

/** True with a plain caret in the page's first text block and no suggestion menu to take the key. */
function inFirstBlock(editor: BlockNoteEditor): boolean {
  if (!editor.isEditable || editor.getExtension(SuggestionMenu)?.shown() === true) return false;
  const { block } = editor.getTextCursorPosition();
  return editor.prosemirrorState.selection.empty && block.id === editor.document[0]?.id && Array.isArray(block.content);
}

function isOnlyEmptyParagraph(editor: BlockNoteEditor): boolean {
  const [first, ...rest] = editor.document;
  if (first === undefined || rest.length > 0 || first.type !== "paragraph" || first.children.length > 0) return false;
  return Array.isArray(first.content) && first.content.length === 0;
}

export const surfaceKeys = createExtension(({ editor: owner }) => ({
  key: "surface-keys",
  // Undo groups first: its paste/drop listener must run before the file handler ends the event.
  prosemirrorPlugins: [undoGroupsPlugin(), pasteFilesPlugin(owner), remoteCaretPlugin(), barScrollMarginPlugin()],
  keyboardShortcuts: {
    // Consumed so BlockNote does not blur the editor. An open suggestion menu keeps its own Escape, a selection
    // still blurs (that closes its toolbar), and so does a row peek: the next Escape closes the peek.
    Escape: ({ editor }) =>
      editor.prosemirrorState.selection.empty &&
      editor.getExtension(SuggestionMenu)?.shown() !== true &&
      editor.prosemirrorView.dom.closest(".peek") === null,
    ArrowUp: ({ editor }) =>
      inFirstBlock(editor) && editor.prosemirrorView.endOfTextblock("up") && focusTitle(editor.prosemirrorView.dom),
    ArrowLeft: ({ editor }) =>
      inFirstBlock(editor) && editor.prosemirrorState.selection.$from.parentOffset === 0 && focusTitle(editor.prosemirrorView.dom),
    Backspace: ({ editor }) => inFirstBlock(editor) && isOnlyEmptyParagraph(editor) && focusTitle(editor.prosemirrorView.dom),
  },
}))();

/** Puts the caret in an empty paragraph at the end of the page, adding one if the last block is anything else. */
function focusEnd(editor: Editor): void {
  const last = editor.document.at(-1);
  if (last === undefined) return;
  const emptyParagraph = last.type === "paragraph" && Array.isArray(last.content) && last.content.length === 0 && last.children.length === 0;
  const target = emptyParagraph ? last : editor.insertBlocks([{ type: "paragraph" }], last, "after")[0];
  if (target === undefined) return;
  editor.focus();
  editor.setTextCursorPosition(target, "end");
}

/** True for blank space outside the editor's blocks: its own padding, or page chrome that is not a control. */
function isBlank(area: Element, root: Element, target: Element): boolean {
  const view = root.querySelector(".bn-editor");
  if (target === view || target === root) return true;
  if (view?.contains(target) === true) return false;
  const control = target.closest(INTERACTIVE);
  return control === null || control === area || !area.contains(control);
}

/** True for a click on blank space under the last block, not the end of a text selection drag. */
function isBelowContent(area: Element, root: Element, event: MouseEvent): boolean {
  const content = root.querySelector(".bn-editor > .bn-block-group");
  const { target } = event;
  if (content === null || !(target instanceof Element) || window.getSelection()?.isCollapsed === false) return false;
  // A menu or picker item removes itself on click before the event gets here; that is not a click on the page.
  if (!target.isConnected) return false;
  return isBlank(area, root, target) && event.clientY > content.getBoundingClientRect().bottom;
}

/** A click below the last block, anywhere down the page or peek, continues writing there. Returns the uninstaller. */
export function installClickBelow(root: HTMLElement, editor: Editor): () => void {
  // The scroller reaches the bottom of the window; `.page` ends with its content.
  const area = root.closest<HTMLElement>(".peek, .scroller") ?? root.closest<HTMLElement>(".page") ?? root;
  const onClick = (event: MouseEvent): void => {
    if (editor.isEditable && isBelowContent(area, root, event)) focusEnd(editor);
  };
  area.addEventListener("click", onClick);
  return () => area.removeEventListener("click", onClick);
}

/**
 * Tab belongs to the editor: when a block cannot indent or outdent, no keymap takes the key and the browser would
 * move focus away, losing what is typed next. Runs after the editor's own handlers. Returns the uninstaller.
 */
export function installTabGuard(root: HTMLElement): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey) return;
    // Only from the text itself: inputs inside blocks (database cells) keep their own tabbing.
    if (event.target instanceof Element && event.target.matches(".bn-editor[contenteditable='true']")) event.preventDefault();
  };
  root.addEventListener("keydown", onKey);
  return () => root.removeEventListener("keydown", onKey);
}

/** A checkbox click toggles the to-do without taking the caret away from where it was typing. */
export function keepCaretOnCheckbox(event: MouseEvent): void {
  const { target } = event;
  if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") return;
  // Only to-do blocks: other checkboxes (inline database properties) must still take focus.
  if (target.closest('[data-content-type="checkListItem"]') !== null) event.preventDefault();
}
