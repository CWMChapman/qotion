// Block "Move to" on the editor side: when it is allowed, what moves, and how Undo finds its way back.
import { createContext } from "react";
import { MOVE_BLOCKS_MAX } from "@tn/core/contracts";
import { isServerReachable } from "../../common/offline/connectivity.ts";
import { toastStore } from "../../common/ui/index.ts";
import type { EditorSchema } from "./schema.ts";

type Editor = EditorSchema["BlockNoteEditor"];
type Block = EditorSchema["Block"];

/** Where the moved blocks came from. */
export interface MoveOrigin {
  /** The moved roots in document order, cut into neighbouring runs: each with the sibling it followed (null = start). */
  runs: Array<{ count: number; afterBlockId: string | null }>;
  /**
   * Puts the caret on the block before the moved ones; call after the move. Does nothing if focus has since gone
   * elsewhere than the body, the editor or `handedBack` (what the picker returned it to).
   */
  restoreCaret: (handedBack: Element | null) => void;
}

export type MoveBlocksHandler = (blockIds: string[], origin: MoveOrigin) => void;

/** Starts a move of these blocks; undefined where the editor's host offers none. */
export const BlockMoveContext = createContext<((editor: Editor, ids: readonly string[]) => void) | undefined>(undefined);

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOVE_HINT = IS_MAC ? "⌘⇧P" : "Ctrl+Shift+P";

export function isMoveKey(event: KeyboardEvent): boolean {
  const mod = IS_MAC ? event.metaKey : event.ctrlKey;
  return mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === "p";
}

const holdsDatabase = (block: Block): boolean => block.type === "databaseView" || block.children.some(holdsDatabase);

/** The blocks of `ids` that are not inside another of them, in the order given. */
function roots(editor: Editor, ids: readonly string[]): Block[] {
  const wanted = new Set(ids);
  const inside = (id: string): boolean => {
    const parent = editor.getParentBlock(id);
    return parent !== undefined && (wanted.has(parent.id) || inside(parent.id));
  };
  return ids.filter((id) => !inside(id)).flatMap((id) => editor.getBlock(id) ?? []);
}

/** Why these blocks cannot move now; undefined when they can. */
export function moveBlockedReason(editor: Editor, ids: readonly string[]): string | undefined {
  if (globalThis.navigator?.onLine === false || !isServerReachable()) return "Needs a connection";
  const blocks = roots(editor, ids);
  if (blocks.some(holdsDatabase)) return "Databases can't be moved this way yet";
  return blocks.length > MOVE_BLOCKS_MAX ? `Move up to ${MOVE_BLOCKS_MAX} blocks at a time` : undefined;
}

function runsOf(editor: Editor, blocks: readonly Block[]): MoveOrigin["runs"] {
  const moving = new Set(blocks.map((block) => block.id));
  const runs: MoveOrigin["runs"] = [];
  for (const { id } of blocks) {
    const parent = editor.getParentBlock(id);
    const siblings = parent?.children ?? editor.document;
    const previous = siblings[siblings.findIndex((b) => b.id === id) - 1];
    const run = runs.at(-1);
    if (previous !== undefined && moving.has(previous.id) && run !== undefined) run.count += 1;
    // The server cannot insert as a first child: a nested first child comes back right after its parent.
    else runs.push({ count: 1, afterBlockId: previous?.id ?? parent?.id ?? null });
  }
  return runs;
}

function planMove(editor: Editor, ids: readonly string[]): { blockIds: string[]; origin: MoveOrigin } {
  const blocks = roots(editor, ids);
  const runs = runsOf(editor, blocks);
  const first = blocks[0]?.id ?? "";
  const before = editor.getPrevBlock(first) ?? editor.getParentBlock(first);
  const restoreCaret = (handedBack: Element | null): void => {
    const active = document.activeElement;
    const free = active === null || active === document.body || active === handedBack;
    if (before === undefined || !(free || editor.domElement?.contains(active) === true)) return;
    const block = editor.getBlock(before.id);
    if (block === undefined || !Array.isArray(block.content)) return;
    // A phone would raise its keyboard.
    if (window.matchMedia?.("(hover: none)").matches !== true) editor.focus();
    editor.setTextCursorPosition(block, "end");
  };
  return { blockIds: blocks.map((block) => block.id), origin: { runs, restoreCaret } };
}

export const SYNC_WAIT_MS = 2_000;

export interface SyncingProvider {
  unsyncedChanges: number;
  on(event: "unsyncedChanges", handler: () => void): unknown;
  off(event: "unsyncedChanges", handler: () => void): unknown;
}

/** The server moves what it holds: true once it has every local edit, false after the wait. */
export function waitSynced(provider: SyncingProvider, timeoutMs: number = SYNC_WAIT_MS): Promise<boolean> {
  if (provider.unsyncedChanges === 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (synced: boolean): void => {
      clearTimeout(timer);
      provider.off("unsyncedChanges", check);
      resolve(synced);
    };
    const check = (): void => {
      if (provider.unsyncedChanges === 0) done(true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    provider.on("unsyncedChanges", check);
  });
}

export async function moveAfterSync(
  at: { editor: Editor; provider: SyncingProvider; onMove: MoveBlocksHandler },
  ids: readonly string[],
): Promise<void> {
  const { editor, provider, onMove } = at;
  const reason = moveBlockedReason(editor, ids);
  if (reason !== undefined) return void toastStore.show({ message: reason });
  if (!(await waitSynced(provider))) return void toastStore.show({ message: "Couldn't move: still saving" });
  // Planned after the wait: a peer may have edited meanwhile.
  const { blockIds, origin } = planMove(editor, ids.filter((id) => editor.getBlock(id) !== undefined));
  if (blockIds.length > 0) onMove(blockIds, origin);
}
