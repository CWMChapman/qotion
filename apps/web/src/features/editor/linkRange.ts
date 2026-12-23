// Link ranges for the touch sheet and bar: taken at the tap, followed through later edits (a peer's included),
// and written only while the editor is editable.
import { trackPosition } from "@blocknote/core";
import { toastStore } from "../../common/ui/toast.ts";
import type { editorSchema } from "./schema.ts";

type Editor = typeof editorSchema.BlockNoteEditor;

export interface Range {
  from: number;
  to: number;
}

/** The range as it is now; null once its text is gone. */
export type TrackedRange = () => Range | null;

/** Where the link drawn by `anchor` is in the document now. */
export function anchorRange(editor: Editor, anchor: HTMLAnchorElement): Range {
  const view = editor.prosemirrorView;
  return { from: view.posAtDOM(anchor, 0), to: view.posAtDOM(anchor, anchor.childNodes.length) };
}

export function trackRange(editor: Editor, range: Range): TrackedRange {
  try {
    const from = trackPosition(editor, range.from, "right");
    const to = trackPosition(editor, range.to, "left");
    return () => {
      try {
        const now = { from: from(), to: to() };
        return now.from < now.to ? now : null;
      } catch {
        return null;
      }
    };
  } catch {
    return () => null;
  }
}

/**
 * Sets the link on a tracked range, or removes it with `null`. A programmatic transaction bypasses `editable`, so
 * that is checked here. Says so when the text went away meanwhile, so the input is not dropped silently.
 */
export function setLinkRange(editor: Editor, tracked: TrackedRange, href: string | null): void {
  if (!editor.isEditable) return;
  const range = tracked();
  if (range === null) {
    toastStore.show({ message: "That text changed, so the link was not updated." });
    return;
  }
  editor.transact((tr) => {
    const mark = tr.doc.type.schema.marks["link"];
    if (mark === undefined) return;
    tr.removeMark(range.from, range.to, mark);
    if (href !== null) tr.addMark(range.from, range.to, mark.create({ href }));
  });
}
