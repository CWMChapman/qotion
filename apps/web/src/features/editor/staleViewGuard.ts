import { createExtension } from "@blocknote/core";

/**
 * y-prosemirror (1.3.7) defers cursor/awareness metas with a `setTimeout(0)` keyed by EditorView and dispatches
 * them with `view.dispatch`. Its destroyed-binding guard reads `binding.isDestroyed`, which does not exist, so a
 * view destroyed in between (an unmount/remount such as StrictMode's, or a page switch) still dispatches. The
 * BlockNote/tiptap editor routes that dispatch to its *current* view state, and the stale transaction throws
 * "Applying a mismatched transaction". Turning a destroyed view's dispatch into a no-op closes the gap.
 */
export function silenceOnDestroy(view: { dispatch: (tr: never) => void }): () => void {
  return () => {
    view.dispatch = () => undefined;
  };
}

export const staleViewGuard = createExtension(({ editor }) => ({
  key: "staleViewGuard",
  mount: () => silenceOnDestroy(editor.prosemirrorView),
}));
