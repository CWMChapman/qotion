// Keys that act on every selected block: indent, turn into, check/open (Cmd+Enter) and the second Cmd+A.
import { createExtension, type BlockNoteEditor, type PartialBlock } from "@blocknote/core";
import { Selection, TextSelection } from "prosemirror-state";
import { applyTurnInto, asOneStep, selectedBlocks, type Picked } from "./turnInto.ts";

type Update = Extract<PartialBlock, { type?: string }>;
type Handler = (context: { editor: BlockNoteEditor }) => boolean;

/** Tab / Shift+Tab with several blocks selected. Handled here because BlockNote gives Tab to the open toolbar. */
function indent(editor: BlockNoteEditor, direction: "in" | "out"): boolean {
  const picked = selectedBlocks(editor);
  const [first] = picked;
  const last = picked.at(-1);
  if (!editor.isEditable || picked.length < 2 || first === undefined || last === undefined) return false;
  // The first of its level has no block to go under; as in Notion, the selected blocks after it still indent.
  const start = direction === "in" ? picked.find((block) => editor.getPrevBlock(block.id) !== undefined) : first;
  if (start === undefined) return true;
  asOneStep(editor, () => {
    editor.transact((tr) => {
      // Both commands move the whole sibling range of the selection at once, so it must not reach past the blocks.
      tr.setSelection(TextSelection.between(tr.doc.resolve(start.from), tr.doc.resolve(last.to)));
      const whole = TextSelection.between(tr.doc.resolve(first.from), tr.doc.resolve(last.to)).getBookmark();
      const applied = tr.mapping.maps.length;
      if (direction === "out") editor.unnestBlock();
      else editor.nestBlock();
      // The skipped blocks stay selected too, so Shift+Tab or another Tab still acts on all of them.
      if (start !== first) tr.setSelection(whole.map(tr.mapping.slice(applied)).resolve(tr.doc));
    });
  });
  return true;
}

/** Converts every selected block with inline content; Cmd+Alt+0 also turns code back into paragraphs. */
function turnInto(editor: BlockNoteEditor, update: Update & { type: string }): boolean {
  if (!editor.isEditable) return false;
  const picked = selectedBlocks(editor);
  const isCode = (block: Picked) => update.type === "paragraph" && block.type === "codeBlock";
  // BlockNote's own guard: converting a table, file or database block would drop its content.
  const targets = picked.filter((block) => block.inline || isCode(block));
  // A single text block keeps BlockNote's own shortcut. Quote has none left (schema.ts), so it is handled here.
  const [only] = picked;
  if (targets.length === 0 || (picked.length === 1 && only !== undefined && !isCode(only) && update.type !== "quote")) return false;
  applyTurnInto(editor, targets, update);
  return true;
}

/** Cmd+Enter: checks or unchecks the selected to-dos, or opens/closes the toggle under the caret. */
function modEnter(editor: BlockNoteEditor): boolean {
  const picked = selectedBlocks(editor);
  const todos = picked.filter((block) => block.type === "checkListItem");
  if (todos.length > 0) {
    if (!editor.isEditable) return false;
    const checked = todos.some((block) => !block.checked);
    asOneStep(editor, () => {
      editor.transact(() => {
        for (const block of todos) editor.updateBlock(block.id, { props: { checked } });
      });
    });
    return true;
  }
  const [only] = picked;
  if (only === undefined || picked.length > 1) return false;
  // Only the block's own content: its children group may hold other toggles.
  const own = `.bn-block[data-id="${only.id}"] > .bn-toggle-wrapper > .bn-toggle-button`;
  const button = editor.prosemirrorView.dom.querySelector<HTMLButtonElement>(own);
  button?.click();
  return button !== null;
}

/** Cmd+A once the current block's text is already selected (or it is empty): select the whole page. */
function selectAllBlocks(editor: BlockNoteEditor): boolean {
  const { $from, $to } = editor.prosemirrorState.selection;
  const oneWholeBlock = $from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size;
  // Table cells keep BlockNote's behaviour; a selection across blocks is already past the first press.
  if ($from.sameParent($to) && (!oneWholeBlock || $from.parent.type.name === "tableParagraph")) return false;
  editor.transact((tr) => {
    tr.setSelection(TextSelection.between(Selection.atStart(tr.doc).$from, Selection.atEnd(tr.doc).$to));
  });
  return true;
}

const into =
  (update: Update & { type: string }): Handler =>
  ({ editor }) =>
    turnInto(editor, update);

export const blockKeys = createExtension({
  key: "selected-block-keys",
  // BlockNote's single-block shortcuts must come after these, or they swallow the key first.
  runsBefore: [
    "heading-shortcuts",
    "bullet-list-item-shortcuts",
    "numbered-list-item-shortcuts",
    "check-list-item-shortcuts",
    "toggle-list-item-shortcuts",
    "paragraph-shortcuts",
    "quote-block-shortcuts",
    "code-block-keyboard-shortcuts",
  ],
  keyboardShortcuts: {
    Tab: ({ editor }) => indent(editor, "in"),
    "Shift-Tab": ({ editor }) => indent(editor, "out"),
    "Mod-Alt-0": into({ type: "paragraph" }),
    "Mod-Alt-1": into({ type: "heading", props: { level: 1 } }),
    "Mod-Alt-2": into({ type: "heading", props: { level: 2 } }),
    "Mod-Alt-3": into({ type: "heading", props: { level: 3 } }),
    "Mod-Shift-6": into({ type: "toggleListItem" }),
    "Mod-Shift-7": into({ type: "numberedListItem" }),
    "Mod-Shift-8": into({ type: "bulletListItem" }),
    "Mod-Shift-9": into({ type: "checkListItem" }),
    "Mod-Alt-q": into({ type: "quote" }),
    "Mod-Enter": ({ editor }) => modEnter(editor),
    "Mod-a": ({ editor }) => selectAllBlocks(editor),
  },
});
