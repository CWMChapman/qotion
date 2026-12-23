// A callout has one colour, as in Notion: picking a text colour turns its box back to the outlined "Default",
// and picking a background turns its text back to default.
import { Plugin } from "prosemirror-state";
import type { Transaction } from "prosemirror-state";

type PmNode = Transaction["doc"];

function callouts(doc: PmNode): Map<string, { node: PmNode; pos: number }> {
  const found = new Map<string, { node: PmNode; pos: number }>();
  doc.descendants((node, pos) => {
    const content = node.type.name === "blockContainer" ? node.firstChild : null;
    if (content?.type.name === "callout") found.set(String(node.attrs["id"]), { node: content, pos: pos + 1 });
    return !node.isTextblock;
  });
  return found;
}

/** An edit made here, as opposed to one applied from the Y.Doc (a peer's, or undo). */
function isLocal(tr: Transaction): boolean {
  const sync: unknown = tr.getMeta("y-sync$");
  return tr.docChanged && !(typeof sync === "object" && sync !== null && "isChangeOrigin" in sync && sync.isChangeOrigin === true);
}

export function colorExclusivity(): Plugin {
  return new Plugin({
    appendTransaction(transactions, before, after) {
      // Typing never changes a colour, so only attribute or node replacements are looked at.
      if (!transactions.some((tr) => isLocal(tr) && tr.steps.some((step) => !("slice" in step) || "gapFrom" in step))) return null;
      const previous = callouts(before.doc);
      let tr: Transaction | null = null;
      for (const [id, { node, pos }] of callouts(after.doc)) {
        const old = previous.get(id)?.node.attrs;
        const { textColor, backgroundColor } = node.attrs;
        if (old === undefined || textColor === "default" || backgroundColor === "default") continue;
        // The colour just picked stays; the other one goes.
        const reset = old["textColor"] !== textColor ? "backgroundColor" : old["backgroundColor"] !== backgroundColor ? "textColor" : null;
        if (reset !== null) tr = (tr ?? after.tr).setNodeAttribute(pos, reset, "default");
      }
      return tr;
    },
  });
}
