// y-prosemirror (1.3.7) restores a selected node (an image) with `NodeSelection.create` even when the change it
// is applying removed that node, and throws "reading 'nodeSize'" of null; undo and redo are dead after it. The
// selection it remembers is therefore only a node selection while the selected node is still in the Y.Doc;
// otherwise it is restored as a text position. Covers undo, redo and remote deletes.
import { NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The y-sync binding, held in that plugin's state. */
function bindingOf(view: EditorView): Record<string, unknown> | null {
  const plugin = view.state.plugins.find((p) => {
    const key: unknown = Reflect.get(p, "key");
    return typeof key === "string" && key.startsWith("y-sync");
  });
  const state: unknown = plugin?.getState(view.state);
  const binding = isRecord(state) ? state["binding"] : null;
  return isRecord(binding) ? binding : null;
}

/** The Y element behind the node selected now. */
function selectedElement(view: EditorView, mapping: unknown): unknown {
  const { selection } = view.state;
  if (!(selection instanceof NodeSelection) || !(mapping instanceof Map)) return undefined;
  return Array.from(mapping).find(([, node]) => node === selection.node)?.[0];
}

function isInDoc(element: unknown): boolean {
  const item = isRecord(element) ? element["_item"] : null;
  return isRecord(item) && item["deleted"] === false;
}

export function keepNodeSelectionRestorable(view: EditorView): void {
  const binding = bindingOf(view);
  if (binding === null) return;
  let remembered: unknown = binding["beforeTransactionSelection"];
  Object.defineProperty(binding, "beforeTransactionSelection", {
    configurable: true,
    enumerable: true,
    get: () => remembered,
    set: (value: unknown) => {
      if (!isRecord(value) || value["type"] !== "node") {
        remembered = value;
        return;
      }
      const element = selectedElement(view, binding["mapping"]);
      remembered = {
        anchor: value["anchor"],
        head: value["head"],
        // Read when the selection is restored, after the change has reached the Y.Doc.
        get type() {
          return isInDoc(element) ? "node" : "text";
        },
      };
    },
  });
}
