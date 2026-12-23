// Two people typing at the same spot. y-prosemirror holds the caret to the character on its right, so a peer's
// insert lands before it and the two words interleave letter by letter. For remote changes the caret is held to
// the character on its left instead, which keeps each person's text in one piece.
import { Plugin, type EditorState } from "prosemirror-state";
import * as Y from "yjs";

interface Selection {
  anchor: Y.RelativePosition;
  head: Y.RelativePosition;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The y-prosemirror sync plugin's state: its Y.Doc and, once the view is up, its binding. */
function syncState(state: EditorState): Record<string, unknown> | null {
  const plugin = state.plugins.find((p) => String(Reflect.get(p, "key")).startsWith("y-sync"));
  const value: unknown = plugin?.getState(state);
  return isRecord(value) ? value : null;
}

function isSelection(value: unknown): value is Selection {
  return isRecord(value) && value["anchor"] instanceof Y.RelativePosition && value["head"] instanceof Y.RelativePosition;
}

/** The same position, attached to the character before it. */
export function leftAttached(position: Y.RelativePosition, doc: Y.Doc): Y.RelativePosition {
  const absolute = Y.createAbsolutePositionFromRelativePosition(position, doc);
  return absolute === null ? position : Y.createRelativePositionFromTypeIndex(absolute.type, absolute.index, -1);
}

export function remoteCaretPlugin(): Plugin {
  return new Plugin({
    view(view) {
      const doc = syncState(view.state)?.["doc"];
      if (!(doc instanceof Y.Doc)) return {};
      const hold = (transaction: Y.Transaction): void => {
        if (transaction.local || view.isDestroyed || !view.state.selection.empty) return;
        const binding = syncState(view.state)?.["binding"];
        if (!isRecord(binding)) return;
        const selection = binding["beforeTransactionSelection"];
        if (!isSelection(selection)) return;
        const caret = leftAttached(selection.head, doc);
        binding["beforeTransactionSelection"] = { ...selection, anchor: caret, head: caret };
      };
      doc.on("beforeTransaction", hold);
      return { destroy: () => doc.off("beforeTransaction", hold) };
    },
  });
}
