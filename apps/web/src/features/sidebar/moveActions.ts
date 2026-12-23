// Moves with feedback: a toast naming the destination, with Undo back to where the page was.
import type { PageId } from "@tn/core/contracts";
import { toastStore } from "../../common/ui/index.ts";
import { undoStack, type UndoEntry } from "../../common/undo/index.ts";
import { movePage, type SidebarMutationEnv } from "./mutations.ts";
import { parentKey, type MoveTarget } from "./tree.ts";
import type { LastMove, SidebarState } from "./types.ts";

interface MoveDeps {
  env: SidebarMutationEnv;
  state: () => SidebarState;
  patch: (patch: Partial<SidebarState>) => void;
}

/** The target that puts `pageId` back exactly where it is now. */
function currentPlace(state: SidebarState, pageId: PageId): MoveTarget | null {
  const page = state.pages[pageId];
  if (page === undefined) return null;
  const siblings = state.children[parentKey(page) ?? ""] ?? [];
  const index = siblings.indexOf(pageId);
  return {
    teamId: page.teamId,
    parentPageId: page.parentType === "page" ? page.parentPageId : null,
    afterId: index > 0 ? (siblings[index - 1] ?? null) : null,
  };
}

function targetName(state: SidebarState, target: MoveTarget): string {
  if (target.parentPageId === null) {
    return state.teams.find((team) => team.id === target.teamId)?.name ?? "teamspace";
  }
  const title = state.pages[target.parentPageId]?.title ?? "";
  return title === "" ? "Untitled" : title;
}

export async function undoMove(deps: MoveDeps, move: LastMove): Promise<void> {
  if (deps.state().lastMove === move) deps.patch({ lastMove: null });
  await movePage(deps.env, move.pageId, move.back);
}

export async function moveWithUndo(deps: MoveDeps, pageId: PageId, target: MoveTarget): Promise<void> {
  const back = currentPlace(deps.state(), pageId);
  const name = targetName(deps.state(), target);
  if (back === null) return;
  const pending = movePage(deps.env, pageId, target);
  // A reorder under the same parent is its own feedback.
  if (back.parentPageId === target.parentPageId && back.teamId === target.teamId) {
    await pending;
    return;
  }
  const move: LastMove = { pageId, back };
  const message = `Moved to ${name}`;
  // Pushed before the server answers: the row has already moved, so Cmd+Z must mean this move.
  const entry: UndoEntry = {
    label: message,
    pageId,
    keepOnRestore: true,
    run: async () => {
      if (await pending) await undoMove(deps, move);
    },
  };
  const undo = undoStack.push(entry);
  if (!(await pending)) return undoStack.remove(entry);
  // Already undone while the request was in flight: nothing left to offer.
  if (!undoStack.has(entry)) return;
  deps.patch({ lastMove: move, lastTrashed: null });
  toastStore.clear();
  entry.toastId = toastStore.show({ message, action: { label: "Undo", onAction: undo }, durationMs: 8_000 });
}
