// Highlights of inline comment threads. A ProseMirror plugin: the input (threads, active
// thread, draft) comes from a per-doc channel, positions are resolved once per pass and mapped through local edits.
import { createExtension } from "@blocknote/core";
import type { ThreadId } from "@tn/core/contracts";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { ySyncPluginKey } from "y-prosemirror";
import type * as Y from "yjs";
import { pmBlocks } from "./anchors/relpos.ts";
import { readDocText, resolveAnchor, type InlineAnchor, type ResolveContext, type Resolution } from "./anchors/resolve.ts";
import { isShown, rangeChannel, type AnchorRect, type RangeInput, type RangePass } from "./rangeChannel.ts";
import "./RangeComments.css";

interface Mark {
  /** Null for the draft. */
  id: ThreadId | null;
  from: number;
  to: number;
  /** A whole non-text block. */
  node: boolean;
}

interface PluginState {
  marks: readonly Mark[];
  hover: readonly string[];
  active: ThreadId | null;
  set: DecorationSet;
}

interface Meta {
  marks?: readonly Mark[];
  active?: ThreadId | null;
  hover?: readonly string[];
}

export const rangeKey = new PluginKey<PluginState>("comment-ranges");

type Look = Pick<PluginState, "hover" | "active">;

function modifiers(base: string, id: ThreadId | null, { hover, active }: Look): string {
  if (id === null) return `${base} ${base}--draft`;
  const classes = [base];
  if (id === active) classes.push(`${base}--active`);
  if (hover.includes(id)) classes.push(`${base}--hover`);
  return classes.join(" ");
}

/** One node decoration per block: ProseMirror merges attributes, so its threads share it. */
function nodeDecoration(marks: readonly Mark[], look: Look): Decoration[] {
  const [first] = marks;
  if (!first) return [];
  const classes = new Set(marks.flatMap((mark) => modifiers("comment-block", mark.id, look).split(" ")));
  const ids = marks.flatMap((mark) => (mark.id === null ? [] : [mark.id]));
  const attrs = { class: [...classes].join(" "), ...(ids.length > 0 ? { "data-thread-ids": ids.join(",") } : {}) };
  return [Decoration.node(first.from, first.to, attrs)];
}

function decorate(doc: EditorView["state"]["doc"], marks: readonly Mark[], look: Look): DecorationSet {
  const nodes = new Map<number, Mark[]>();
  const inline: Decoration[] = [];
  for (const mark of marks) {
    if (mark.node) {
      nodes.set(mark.from, [...(nodes.get(mark.from) ?? []), mark]);
      continue;
    }
    // `nodeName` keeps each thread its own span, so overlaps nest and their backgrounds compose.
    const attrs = { nodeName: "span", class: modifiers("comment-range", mark.id, look) };
    inline.push(Decoration.inline(mark.from, mark.to, mark.id === null ? attrs : { ...attrs, "data-thread-ids": mark.id }));
  }
  return DecorationSet.create(doc, [...inline, ...[...nodes.values()].flatMap((group) => nodeDecoration(group, look))]);
}

type MapPos = (pos: number, assoc: 1 | -1) => number;

/**
 * y-prosemirror applies a remote or undo change as one replace of the whole doc, which `tr.mapping` reads as
 * "every position deleted". This maps through the part that really differs instead.
 */
function changedMapping({ before, doc }: Transaction): MapPos {
  const start = before.content.findDiffStart(doc.content);
  const end = before.content.findDiffEnd(doc.content);
  if (start === null || !end) return (pos) => pos;
  // With repeated content the two scans can overlap.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  const oldEnd = end.a + overlap;
  const newEnd = end.b + overlap;
  // Same size (formatting, say): every position still stands.
  if (oldEnd === newEnd) return (pos) => pos;
  return (pos, assoc) => {
    if (pos < start) return pos;
    if (pos > oldEnd) return pos + newEnd - oldEnd;
    let side: number = assoc;
    if (oldEnd > start && pos === start) side = -1;
    else if (oldEnd > start && pos === oldEnd) side = 1;
    return side < 0 ? start : newEnd;
  };
}

function applyState(tr: Transaction, previous: PluginState): PluginState {
  const meta: Meta | undefined = tr.getMeta(rangeKey);
  if (meta) {
    const next = { ...previous, ...meta };
    return { ...next, set: decorate(tr.doc, next.marks, next) };
  }
  if (!tr.docChanged) return previous;
  const remote = tr.getMeta(ySyncPluginKey)?.isChangeOrigin === true;
  const map: MapPos = remote ? changedMapping(tr) : (pos, assoc) => tr.mapping.map(pos, assoc);
  const marks = previous.marks.flatMap((mark) => {
    const from = map(mark.from, 1);
    const to = map(mark.to, -1);
    return from < to ? [{ ...mark, from, to }] : [];
  });
  const set = remote ? decorate(tr.doc, marks, previous) : previous.set.map(tr.mapping, tr.doc);
  return { ...previous, marks, set };
}

/** A block draft tints the whole block, also where its thread will highlight the text. */
function draftResolution(draft: InlineAnchor, context: ResolveContext): Resolution {
  const resolution = resolveAnchor(draft, context);
  if (draft.kind !== "block" || resolution.state !== "ok") return resolution;
  const block = pmBlocks(context.pmDoc).get(draft.blockId);
  return block ? { ...resolution, from: block.nodeFrom, to: block.nodeTo, node: true } : resolution;
}

/** Resolves every thread and the draft against the current doc; only shown threads are drawn. */
function buildPass(doc: Y.Doc, view: EditorView, input: RangeInput): { marks: Mark[]; pass: RangePass } {
  const text = readDocText(doc);
  const context = { text, pmDoc: view.state.doc, ready: true };
  const resolutions = new Map<ThreadId, Resolution>();
  const marks: Mark[] = [];
  const mark = (id: ThreadId | null, resolution: Resolution): void => {
    if (resolution.state === "ok") marks.push({ id, from: resolution.from, to: resolution.to, node: resolution.node });
  };
  for (const thread of input.threads) {
    const resolution = resolveAnchor(thread.anchor, context);
    resolutions.set(thread.id, resolution);
    if (isShown(thread)) mark(thread.id, resolution);
  }
  if (input.draft) mark(null, draftResolution(input.draft, context));
  return { marks, pass: { text, resolutions } };
}

type When = "now" | "frame" | "idle";

const IDLE_MS = 100;

/** Runs passes for one editor view: at once for new input, per frame for remote changes, after local typing. */
function passRunner(doc: Y.Doc, view: EditorView) {
  const channel = rangeChannel(doc);
  let cancel: (() => void) | null = null;
  let idling = false;
  /** The last pass had input, so an emptied one still has to be published. */
  let had = false;
  const run = (): void => {
    cancel = null;
    // A dispatch would end an IME composition.
    if (view.composing) return schedule("idle");
    const input = channel.input();
    const empty = input.threads.length === 0 && input.draft === null;
    const shown = rangeKey.getState(view.state);
    if (empty && !had) return;
    had = !empty;
    const { marks, pass } = buildPass(doc, view, input);
    if (marks.length > 0 || (shown?.marks.length ?? 0) > 0) {
      view.dispatch(view.state.tr.setMeta(rangeKey, { marks, active: input.activeThreadId } satisfies Meta));
    }
    channel.publish(pass);
  };
  function schedule(when: When): void {
    if (when === "now") {
      cancel?.();
      return run();
    }
    const framed = when === "frame" && typeof requestAnimationFrame === "function";
    // A remote change must not wait for the typing timer.
    if (cancel && !(framed && idling)) return;
    cancel?.();
    idling = !framed;
    if (framed) {
      const frame = requestAnimationFrame(run);
      cancel = () => cancelAnimationFrame(frame);
    } else {
      const timer = setTimeout(run, IDLE_MS);
      cancel = () => clearTimeout(timer);
    }
  }
  const unsubscribe = channel.onInput(() => schedule("now"));
  // The view is still being built here, so the first pass waits a frame.
  schedule("frame");
  return {
    schedule,
    destroy(): void {
      unsubscribe();
      cancel?.();
      cancel = () => undefined;
    },
  };
}

/** The threads of the highlights under an element, innermost first. */
function threadsAt(target: EventTarget | null): string[] {
  const ids: string[] = [];
  let element = target instanceof Node ? (target instanceof Element ? target : target.parentElement) : null;
  for (; element; element = element.parentElement) {
    ids.push(...(element.getAttribute("data-thread-ids")?.split(",") ?? []));
  }
  return ids;
}

function setHover(view: EditorView, hover: string[]): void {
  const current = rangeKey.getState(view.state)?.hover ?? [];
  if (current.join() !== hover.join()) view.dispatch(view.state.tr.setMeta(rangeKey, { hover } satisfies Meta));
}

function anchorRect(view: EditorView, pos: number): AnchorRect | null {
  try {
    const { top, bottom } = view.coordsAtPos(Math.min(pos, view.state.doc.content.size));
    return { top, bottom, centerY: (top + bottom) / 2 };
  } catch {
    return null;
  }
}

/** A click on a highlight opens every thread covering it, shortest first. The caret still moves. */
function openAt(doc: Y.Doc, view: EditorView, event: MouseEvent): void {
  const { onOpen } = rangeChannel(doc).input();
  const ids = new Set(threadsAt(event.target));
  // A drag that selects text also ends in a click.
  if (!onOpen || ids.size === 0 || window.getSelection()?.isCollapsed === false) return;
  const covering = (rangeKey.getState(view.state)?.marks ?? [])
    .flatMap((mark) => (mark.id !== null && ids.has(mark.id) ? [{ ...mark, id: mark.id }] : []))
    .sort((a, b) => a.to - a.from - (b.to - b.from));
  const [shortest] = covering;
  if (!shortest) return;
  const clicked = typeof document.elementFromPoint === "function"
    ? view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
    : undefined;
  const pos = clicked ?? shortest.from;
  onOpen(covering.map((mark) => mark.id), () => anchorRect(view, pos));
}

export function commentRangesPlugin(doc: Y.Doc): Plugin<PluginState> {
  return new Plugin<PluginState>({
    key: rangeKey,
    state: {
      init: () => ({ marks: [], hover: [], active: null, set: DecorationSet.empty }),
      apply: (tr, previous) => applyState(tr, previous),
    },
    props: {
      decorations: (state) => rangeKey.getState(state)?.set,
      handleDOMEvents: {
        mouseover: (view, event) => (setHover(view, threadsAt(event.target)), false),
        mouseout: (view, event) => (setHover(view, threadsAt(event.relatedTarget)), false),
        click: (view, event) => (openAt(doc, view, event), false),
      },
    },
    view: (view) => {
      const runner = passRunner(doc, view);
      return {
        update: (_view, prevState) => {
          if (view.state.doc !== prevState.doc) runner.schedule(ySyncPluginKey.getState(view.state)?.isChangeOrigin === true ? "frame" : "idle");
        },
        destroy: () => runner.destroy(),
      };
    },
  });
}

export const commentRanges = (doc: Y.Doc) => createExtension({ key: "comment-ranges", prosemirrorPlugins: [commentRangesPlugin(doc)] });
