// Colour writes for the touch bar, to a range tracked the same way as a link's (linkRange.ts).
import type { TrackedRange } from "./linkRange.ts";
import type { editorSchema } from "./schema.ts";

type Editor = typeof editorSchema.BlockNoteEditor;

export interface ColorChange {
  style: "textColor" | "backgroundColor";
  color: string;
}

/** Colours a tracked range; "default" removes the colour. Same `editable` check as links. */
export function setColorRange(editor: Editor, tracked: TrackedRange, { style, color }: ColorChange): void {
  const range = tracked();
  if (!editor.isEditable || range === null) return;
  editor.transact((tr) => {
    const mark = tr.doc.type.schema.marks[style];
    if (mark === undefined) return;
    tr.removeMark(range.from, range.to, mark);
    if (color !== "default") tr.addMark(range.from, range.to, mark.create({ stringValue: color }));
  });
}
