// Feeds the page's inline threads into the highlight plugin and repairs the anchors an edit broke.
import type { HealAnchorItem, ThreadId } from "@tn/core/contracts";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Awareness } from "y-protocols/awareness";
import type * as Y from "yjs";
import { commentsStore, reportOrphans, resolvedRangesOf } from "../../comments/index.ts";
import { findHeal, isHealLeader, needsHeal } from "./anchors/heal.ts";
import type { InlineAnchor } from "./anchors/resolve.ts";
import { createHealScheduler } from "./healScheduler.ts";
import { isShown, rangeChannel, type OpenThreads, type RangePass, type RangeThread } from "./rangeChannel.ts";

/** Where a thread sits now: the block of its resolved start, and that position. */
export interface Placement {
  blockId: string;
  from: number;
}

export interface RangeHighlightsProps {
  doc: Y.Doc;
  awareness: Awareness;
  threads: readonly RangeThread[];
  activeThreadId?: ThreadId | null | undefined;
  draftAnchor?: InlineAnchor | null | undefined;
  onOpenThreads?: OpenThreads | undefined;
  onPlaced?: ((placements: ReadonlyMap<ThreadId, Placement>) => void) | undefined;
}

function placementsOf({ resolutions }: RangePass): Map<ThreadId, Placement> {
  const placements = new Map<ThreadId, Placement>();
  for (const [id, resolution] of resolutions) {
    if (resolution.state === "ok") placements.set(id, { blockId: resolution.blockId, from: resolution.from });
  }
  return placements;
}

/** Resolved ranges, resolved against the doc only to report lost text. Another page's stay `pending` here. */
function useResolvedRanges(): readonly RangeThread[] {
  const all = useSyncExternalStore(commentsStore.subscribe, () => commentsStore.getState().threads);
  return useMemo(() => resolvedRangesOf(all), [all]);
}

/** The shown threads of this page whose anchor an edit broke. No page search. */
function brokenThreads({ text }: RangePass, threads: readonly RangeThread[]) {
  const pageId = commentsStore.getState().pageId;
  return threads.filter((thread) => isShown(thread) && thread.pageId === pageId && needsHeal(thread.anchor, text));
}

function healsFor(pass: RangePass, threads: readonly RangeThread[]): HealAnchorItem[] {
  return brokenThreads(pass, threads).flatMap((thread) => {
    const found = findHeal(thread.anchor, pass.text);
    return found ? [{ threadId: thread.id, version: thread.version, ...found }] : [];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Whether this client has the lowest user id online (every reader may comment). */
function leads(awareness: Awareness): boolean {
  const userId = (state: unknown): string | null => {
    const user = isRecord(state) ? state["user"] : null;
    return isRecord(user) && typeof user["id"] === "string" ? user["id"] : null;
  };
  const self = userId(awareness.getLocalState());
  const online = [...awareness.getStates().values()].flatMap((state) => userId(state) ?? []);
  return self === null || isHealLeader(self, online);
}

function useHealing(doc: Y.Doc, awareness: Awareness, threads: readonly RangeThread[]): void {
  const latest = useRef(threads);
  useEffect(() => {
    latest.current = threads;
  }, [threads]);
  useEffect(() => {
    let pass: RangePass | null = null;
    const scheduler = createHealScheduler({
      hasCandidates: () => pass !== null && brokenThreads(pass, latest.current).length > 0,
      candidates: () => (pass ? healsFor(pass, latest.current) : []),
      isLeader: () => leads(awareness),
      send: (items) => void commentsStore.actions.healAnchors(items),
      random: Math.random,
    });
    const onUpdate = (): void => {
      commentsStore.actions.clearHealRefusals();
      scheduler.docChanged();
    };
    doc.on("update", onUpdate);
    const unsubscribe = rangeChannel(doc).onPass((next) => {
      pass = next;
      scheduler.pass();
    });
    return () => {
      unsubscribe();
      doc.off("update", onUpdate);
      scheduler.stop();
    };
  }, [doc, awareness]);
}

/** Renders nothing: the highlights are editor decorations. */
export function RangeHighlights(props: RangeHighlightsProps): null {
  const { doc, awareness, threads, activeThreadId = null, draftAnchor = null } = props;
  const callbacks = useRef(props);
  useEffect(() => {
    callbacks.current = props;
  });
  const opens = props.onOpenThreads !== undefined;

  // Before the input effect, so the first pass is heard.
  useHealing(doc, awareness, threads);
  const resolved = useResolvedRanges();

  useEffect(() => {
    let last = "";
    return rangeChannel(doc).onPass((pass) => {
      // A pending anchor is not judged: it keeps what was last said about it.
      const judged = [...pass.resolutions].filter(([, found]) => found.state !== "pending");
      const orphaned = judged.flatMap(([id, found]) => (found.state === "orphan" ? [id] : []));
      reportOrphans(judged.map(([id]) => id), orphaned);
      const placements = placementsOf(pass);
      const key = JSON.stringify([...placements]);
      if (key === last) return;
      last = key;
      callbacks.current.onPlaced?.(placements);
    });
  }, [doc]);

  useEffect(() => {
    rangeChannel(doc).setInput({
      threads: [...threads, ...resolved],
      activeThreadId,
      draft: draftAnchor,
      onOpen: opens ? (ids, rect) => callbacks.current.onOpenThreads?.(ids, rect) : undefined,
    });
  }, [doc, threads, resolved, activeThreadId, draftAnchor, opens]);

  useEffect(() => () => rangeChannel(doc).setInput({ threads: [], activeThreadId: null, draft: null }), [doc]);

  return null;
}
