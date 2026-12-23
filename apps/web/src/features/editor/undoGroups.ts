// Splits the collaboration undo history into small steps. Yjs merges every change that follows the last one within
// `captureTimeout`, with no upper bound, so without this one undo erases a whole burst of typing. A new step starts
// before a structural change, at a word boundary in an old group, in a group that is too old, and before paste/drop.
// Decided in `appendTransaction`, which runs before y-prosemirror writes the change to the Y.Doc.
import { Plugin, type EditorState, type Transaction } from "prosemirror-state";
import { keepOthersText } from "./keepOthersText.ts";
import { keepNodeSelectionRestorable } from "./nodeSelectionRestore.ts";

/** Yjs UndoManager's default `captureTimeout`: after a longer pause it starts a new step by itself. */
const CAPTURE_TIMEOUT_MS = 500;
const WORD_STEP_MS = 1_000;
const MAX_STEP_MS = 3_000;
const BOUNDARY = /^[\s\p{P}]$/u;

export interface GroupState {
  startedAt: number;
  changedAt: number;
}

export interface Change {
  now: number;
  /** Blocks were added, removed, moved, nested or changed type. */
  structural: boolean;
  /** The first character of a word was just typed. */
  wordStart: boolean;
}

export const NO_GROUP: GroupState = { startedAt: -Infinity, changedAt: -Infinity };

/** Whether `change` must open a new undo step, and the group it then belongs to. */
export function nextGroup(group: GroupState, change: Change): { stop: boolean; group: GroupState } {
  const { now, structural, wordStart } = change;
  const age = now - group.startedAt;
  const paused = now - group.changedAt >= CAPTURE_TIMEOUT_MS;
  const stop = structural || age >= MAX_STEP_MS || (wordStart && age >= WORD_STEP_MS);
  return { stop, group: { startedAt: stop || paused ? now : group.startedAt, changedAt: now } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasStopCapturing(value: unknown): value is { stopCapturing(): void } {
  return isRecord(value) && typeof value["stopCapturing"] === "function";
}

/** The collaboration UndoManager, held in the y-undo plugin state. */
function undoManagerOf(state: EditorState): { stopCapturing(): void } | null {
  const plugin = state.plugins.find((p) => {
    const key: unknown = Reflect.get(p, "key");
    return typeof key === "string" && key.startsWith("y-undo");
  });
  const pluginState: unknown = plugin?.getState(state);
  const manager = isRecord(pluginState) ? pluginState["undoManager"] : null;
  return hasStopCapturing(manager) ? manager : null;
}

/** One entry per block: its depth, id and type. Typing does not change it. */
function structureOf(doc: EditorState["doc"]): string {
  const blocks: string[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "blockContainer") {
      blocks.push(`${doc.resolve(pos).depth}:${String(node.attrs["id"])}:${node.firstChild?.type.name ?? ""}`);
    }
    return !node.isTextblock;
  });
  return blocks.join("|");
}

function startedWord(before: EditorState, after: EditorState): boolean {
  const { $from, empty } = after.selection;
  if (!empty || !$from.parent.isTextblock || after.doc.content.size !== before.doc.content.size + 1) return false;
  const [previous, typed] = $from.parent.textBetween(0, $from.parentOffset).slice(-2);
  return previous !== undefined && typed !== undefined && BOUNDARY.test(previous) && !BOUNDARY.test(typed);
}

/** Local edits that will be recorded: not untracked, and not applied from the Y.Doc (remote, undo, redo). */
function isTracked(tr: Transaction): boolean {
  const sync: unknown = tr.getMeta("y-sync$");
  return tr.docChanged && tr.getMeta("addToHistory") !== false && !(isRecord(sync) && sync["isChangeOrigin"] === true);
}

/** What a batch of transactions means for the undo steps; `tracked` false: it is not recorded at all. */
export function changeOf(
  before: EditorState,
  after: EditorState,
  transactions: readonly Transaction[],
): { tracked: boolean; structural: boolean; wordStart: boolean } {
  if (!transactions.some(isTracked)) return { tracked: false, structural: false, wordStart: false };
  return { tracked: true, structural: structureOf(before.doc) !== structureOf(after.doc), wordStart: startedWord(before, after) };
}

export function undoGroupsPlugin(now: () => number = Date.now): Plugin {
  let group = NO_GROUP;
  return new Plugin({
    appendTransaction(transactions, before, after) {
      const { tracked, structural, wordStart } = changeOf(before, after, transactions);
      if (!tracked) return null;
      const next = nextGroup(group, { now: now(), structural, wordStart });
      group = next.group;
      if (next.stop) undoManagerOf(after)?.stopCapturing();
      return null;
    },
    // Capture phase: BlockNote's own paste/drop handlers end the event before a ProseMirror prop would see it.
    view(view) {
      keepNodeSelectionRestorable(view);
      keepOthersText(undoManagerOf(view.state));
      const split = (): void => {
        undoManagerOf(view.state)?.stopCapturing();
        group = NO_GROUP;
      };
      view.dom.addEventListener("paste", split, true);
      view.dom.addEventListener("drop", split, true);
      return {
        destroy() {
          view.dom.removeEventListener("paste", split, true);
          view.dom.removeEventListener("drop", split, true);
        },
      };
    },
  });
}
