// Undo removes what the user inserted. A block they inserted may since hold a collaborator's text, and deleting the
// block would take that with it. Yjs deletes the user's own items children first, then asks about each parent.
import * as Y from "yjs";

const WRAPPERS = new Set(["blockContainer", "blockGroup"]);
const INLINE_ATOMS = new Set(["mention", "pageMention", "dateMention"]);

/** Live text or inline nodes anywhere inside. Own text is already gone by the time a parent is asked about. */
function hasText(type: unknown): boolean {
  if (type instanceof Y.Text) return type.length > 0;
  if (!(type instanceof Y.XmlElement)) return false;
  return INLINE_ATOMS.has(type.nodeName) || type.toArray().some(hasText);
}

/** The element must stay: a wrapper with text in it, or the content a kept block cannot be without. */
export function holdsOthersText(element: Y.XmlElement): boolean {
  if (WRAPPERS.has(element.nodeName)) return hasText(element);
  const { parent } = element;
  if (!(parent instanceof Y.XmlElement)) return false;
  // A table keeps all its rows and cells, or none.
  if (parent.nodeName !== "blockContainer") return hasText(element) || holdsOthersText(parent);
  const siblings = parent.toArray().filter((child) => child !== element && child instanceof Y.XmlElement);
  // Undoing a "turn into" has already put the old content back beside this one.
  if (siblings.some((child) => child instanceof Y.XmlElement && child.nodeName !== "blockGroup")) return false;
  return hasText(parent);
}

interface Filtered {
  deleteFilter: (item: Y.Item) => boolean;
}

function isFiltered(value: unknown): value is Filtered {
  return typeof value === "object" && value !== null && "deleteFilter" in value && typeof value.deleteFilter === "function";
}

/** The plugin view is rebuilt on a remount, with the same manager: wrap its filter once. */
const narrowed = new WeakSet<object>();

/** Narrows the collaboration UndoManager's own delete filter. */
export function keepOthersText(manager: unknown): void {
  if (!isFiltered(manager) || narrowed.has(manager)) return;
  narrowed.add(manager);
  const base = manager.deleteFilter;
  manager.deleteFilter = (item) => {
    const { content } = item;
    if (content instanceof Y.ContentType) {
      const { type } = content;
      if (type instanceof Y.Text && type.length > 0) return false;
      if (type instanceof Y.XmlElement && holdsOthersText(type)) return false;
    }
    return base(item);
  };
}
