// Clicks inside the live database belong to the database, not to ProseMirror (which would select the whole
// block and scroll to it). Tiptap's node view only claims events whose target is an input or button itself.
// Stopping propagation in the DOM would also starve React's handlers and the popovers' outside-click
// listeners, so instead the enclosing node view is told these events are not the editor's.

interface NodeViewDesc {
  stopEvent(event: Event): boolean;
}

function isNodeViewDesc(value: unknown): value is NodeViewDesc {
  return typeof value === "object" && value !== null && "stopEvent" in value && typeof value.stopEvent === "function";
}

const claimed = new WeakSet<NodeViewDesc>();

function claim(root: HTMLElement): void {
  for (let node: HTMLElement | null = root; node !== null; node = node.parentElement) {
    if (!("pmViewDesc" in node) || !isNodeViewDesc(node.pmViewDesc)) continue;
    const desc = node.pmViewDesc;
    if (claimed.has(desc)) return;
    claimed.add(desc);
    const original = desc.stopEvent.bind(desc);
    // Drag and drop stay with the editor, so blocks can still be dropped around the database.
    desc.stopEvent = (event) =>
      (!/^(drag|drop)/.test(event.type) && event.target instanceof Node && root.contains(event.target)) || original(event);
    return;
  }
}

/** Ref for the block's root. Claims lazily: the editor attaches the node view after React renders it. */
export function keepEventsFromEditor(root: HTMLDivElement | null): (() => void) | undefined {
  if (root === null) return undefined;
  const onDown = (): void => claim(root);
  root.addEventListener("mousedown", onDown, true);
  return () => root.removeEventListener("mousedown", onDown, true);
}
