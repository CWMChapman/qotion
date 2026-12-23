// The data between the React side and the highlight plugin of one page body.
import type { ThreadId } from "@tn/core/contracts";
import type * as Y from "yjs";
import type { DocText, InlineAnchor, Resolution } from "./anchors/resolve.ts";

/** The parts of a thread the highlight and heal passes read. */
export interface RangeThread {
  readonly id: ThreadId;
  readonly pageId: string;
  readonly version: number;
  readonly resolvedAt: string | null;
  readonly anchor: InlineAnchor;
  readonly comments: readonly { readonly deletedAt: string | null }[];
}

export interface AnchorRect {
  top: number;
  bottom: number;
  centerY: number;
}

export type OpenThreads = (threadIds: ThreadId[], getAnchorRect: () => AnchorRect | null) => void;

export interface RangeInput {
  threads: readonly RangeThread[];
  activeThreadId: ThreadId | null;
  /** The selection being commented, until it is posted or cancelled. */
  draft: InlineAnchor | null;
  onOpen?: OpenThreads | undefined;
}

export interface RangePass {
  text: DocText;
  resolutions: ReadonlyMap<ThreadId, Resolution>;
}

/** Between the React side and the plugin of one page body. */
export interface RangeChannel {
  input(): RangeInput;
  setInput(input: RangeInput): void;
  onInput(listener: () => void): () => void;
  onPass(listener: (pass: RangePass) => void): () => void;
  publish(pass: RangePass): void;
}

const EMPTY_INPUT: RangeInput = { threads: [], activeThreadId: null, draft: null };

function createChannel(): RangeChannel {
  let current = EMPTY_INPUT;
  let last: RangePass | null = null;
  const inputs = new Set<() => void>();
  const passes = new Set<(pass: RangePass) => void>();
  return {
    input: () => current,
    setInput(input) {
      current = input;
      inputs.forEach((listener) => listener());
    },
    onInput(listener) {
      inputs.add(listener);
      return () => void inputs.delete(listener);
    },
    onPass(listener) {
      passes.add(listener);
      if (last) listener(last);
      return () => void passes.delete(listener);
    },
    publish(pass) {
      last = pass;
      passes.forEach((listener) => listener(pass));
    },
  };
}

const channels = new WeakMap<Y.Doc, RangeChannel>();

export function rangeChannel(doc: Y.Doc): RangeChannel {
  const found = channels.get(doc) ?? createChannel();
  channels.set(doc, found);
  return found;
}

/** Open, not emptied (a thread whose every comment is deleted is as good as gone). */
export function isShown(thread: RangeThread): boolean {
  const emptied = thread.comments.length > 0 && thread.comments.every((comment) => comment.deletedAt !== null);
  return thread.resolvedAt === null && !emptied;
}
