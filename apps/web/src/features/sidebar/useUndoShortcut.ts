import { useEffect } from "react";
import { getSocket } from "../../common/realtime/index.ts";
import { undoStack } from "../../common/undo/index.ts";
import type { SidebarContext } from "./types.ts";

/** Whose entries the stack holds; it must not follow the user into another workspace. */
let owner: string | null = null;

/** Cmd/Ctrl+Z undoes the last move or Move to Trash; editable targets keep their own undo. */
export function useUndoShortcut(ctx: SidebarContext): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== "z") return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName))) return;
      if (undoStack.undoLast() !== null) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // A page restored or deleted anywhere makes its entries and their toasts stale (trash-edge-03).
  useEffect(() => {
    const next = `${ctx.userId}:${ctx.workspaceId}`;
    if (owner !== null && owner !== next) undoStack.clear();
    owner = next;
    return getSocket(ctx.account, ctx.userId, ctx.workspaceId).subscribe((event) => {
      if (event.event !== "page.restored" && event.event !== "page.deleted") return;
      const cause = event.event === "page.restored" ? "restored" : "deleted";
      for (const pageId of event.pageIds) undoStack.dropFor(pageId, cause);
    });
  }, [ctx]);
}
