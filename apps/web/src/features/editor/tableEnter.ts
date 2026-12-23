// Enter in a table cell goes to the cell below with the caret at its end. BlockNote selects that cell's whole
// content, so the next keystroke replaced it.
import { createExtension, type BlockNoteEditor } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";
import { TextSelection } from "prosemirror-state";

const CELLS: readonly string[] = ["tableCell", "tableHeader"];

/** What is read of a ProseMirror row or cell (prosemirror-model is not a direct dependency). */
interface Node {
  attrs: Record<string, unknown>;
  childCount: number;
  nodeSize: number;
  child(index: number): Node;
}

const span = (cell: Node): number => Number(cell.attrs["colspan"] ?? 1);

/** The table column the row's `index`th cell starts in. */
function columnOf(row: Node, index: number): number {
  let column = 0;
  for (let i = 0; i < index; i += 1) column += span(row.child(i));
  return column;
}

/** Offset, from the row's first cell, of the end of the cell covering `column` (the last cell if the row is short). */
function endOfColumn(row: Node, column: number): number {
  let end = 0;
  let covered = 0;
  for (let i = 0; i < row.childCount && covered <= column; i += 1) {
    end += row.child(i).nodeSize;
    covered += span(row.child(i));
  }
  return end - 1;
}

function enterInCell(editor: BlockNoteEditor): boolean {
  if (editor.getExtension(SuggestionMenu)?.shown() === true) return false;
  const { $from } = editor.prosemirrorState.selection;
  let depth = $from.depth;
  while (depth > 0 && !CELLS.includes($from.node(depth).type.name)) depth -= 1;
  if (depth < 2) return false;
  const row = $from.node(depth - 1);
  const table = $from.node(depth - 2);
  const rowIndex = $from.index(depth - 2);
  const next = table.maybeChild(rowIndex + 1);
  // The last row: the key is still taken, so nothing in the cell changes.
  if (next === null) return true;
  const rowStart = $from.before(depth - 1) + row.nodeSize + 1;
  const end = rowStart + endOfColumn(next, columnOf(row, $from.index(depth - 1)));
  editor.transact((tr) => tr.setSelection(TextSelection.near(tr.doc.resolve(end), -1)).scrollIntoView());
  return true;
}

export const tableEnter = createExtension({
  key: "table-cell-enter",
  runsBefore: ["BlockNoteTableExtension"],
  keyboardShortcuts: { Enter: ({ editor }) => enterInCell(editor) },
});
