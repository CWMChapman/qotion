// "Comment" from the selection toolbar, the keyboard bar or Cmd+Shift+M: selected text makes a range, a caret or
// a node selection makes a block comment.
import { ySyncPluginKey } from "y-prosemirror";
import type { editorSchema } from "../schema.ts";
import { selectionAnchor, type Selection } from "./anchors/quote.ts";
import { readDocText, type InlineAnchor } from "./anchors/resolve.ts";

export interface CommentTargets {
  /** Opens the composer on a block; no Comment button without it. */
  onCommentBlock: ((blockId: string) => void) | undefined;
  /** Without it, selected text is commented as its block. */
  onCommentRange?: ((anchor: InlineAnchor) => void) | undefined;
}

type Editor = typeof editorSchema.BlockNoteEditor;

type State = Editor["prosemirrorState"];

/**
 * The selection's two ends. Selected table cells (a drag across them) count when they follow each other, since a
 * range holds everything between its ends; a column or a block of cells does not, and is commented as its table.
 */
function textSelected(doc: State["doc"], selection: State["selection"]): Selection | null {
  if (!("$anchorCell" in selection)) return { from: selection.from, to: selection.to };
  const from = Math.min(...selection.ranges.map((range) => range.$from.pos));
  const to = Math.max(...selection.ranges.map((range) => range.$to.pos));
  let cells = 0;
  doc.nodesBetween(from, to, (node) => {
    if (node.type.name === "tableParagraph") cells += 1;
  });
  return cells === selection.ranges.length ? { from, to } : null;
}

/** The selected text as a range anchor; null at a caret or on a node. */
export function selectedRange(editor: Editor): InlineAnchor | null {
  const state = editor.prosemirrorState;
  const { selection } = state;
  if (selection.empty || "node" in selection) return null;
  const doc = ySyncPluginKey.getState(state)?.doc;
  const span = textSelected(state.doc, selection);
  if (!doc || !span) return null;
  const anchor = selectionAnchor(readDocText(doc), state.doc, span);
  return anchor?.kind === "range" ? anchor : null;
}

export function startComment(editor: Editor, { onCommentBlock, onCommentRange }: CommentTargets): void {
  const range = onCommentRange === undefined ? null : selectedRange(editor);
  if (range) onCommentRange?.(range);
  else onCommentBlock?.((editor.getSelection()?.blocks[0] ?? editor.getTextCursorPosition().block).id);
}
