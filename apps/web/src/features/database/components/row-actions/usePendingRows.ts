// The rows on their way to the server: sent one after the other, so they land in the order they were typed.
import { useCallback, useEffect, useRef, useState } from "react";
import type { RowId, RowProps } from "@tn/core/contracts";
import { useStableCallback } from "../../../../common/hooks/useStableCallback.ts";
import { databaseActions } from "../../store.ts";
import type { DbRef } from "../../selectors.ts";
import { type DoneHow, type TypeAhead, startTypeAhead } from "./typeAhead.ts";

/** A row on screen that the server has not answered for yet. */
export interface PendingEntry {
  key: number;
  /** Which "New page" slot of the view it belongs to (a group). */
  slot: string;
  /** `undefined` appends, `null` puts it first, an id puts it after that row. */
  afterRowId: RowId | null | undefined;
  props: RowProps;
  /** From a bottom "New page" button: Enter goes on to the next row. */
  chain: boolean;
  /** The empty row after an Enter: nothing is sent until it has a title. */
  draft: boolean;
  typed: TypeAhead;
}

export type DraftSource = Pick<PendingEntry, "slot" | "props">;

export interface PendingHandlers {
  /** `entry` exists on the server now. `movedOn`: the user is already typing the next row. */
  created: (rowId: RowId, entry: PendingEntry, movedOn: boolean) => void;
  /** A draft was closed: focus goes back to the last row. */
  closed: () => void;
}

let nextKey = 0;

function draftAfter(from: DraftSource): PendingEntry {
  const typed: TypeAhead = { text: "", commit: false, stop: () => undefined };
  return { key: ++nextKey, slot: from.slot, afterRowId: undefined, props: from.props, chain: true, draft: true, typed };
}

/** Sends one create after the other. `settled` runs for each, `created` only for those the server took. */
function useCreateQueue(dbRef: DbRef, settled: (entry: PendingEntry) => void, created: (rowId: RowId, entry: PendingEntry) => void) {
  const inFlight = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const send = (entry: PendingEntry): Promise<void> => {
    const { props, afterRowId } = entry;
    return databaseActions.createRow(dbRef, afterRowId === undefined ? { props } : { props, afterRowId }).then(
      (rowId) => {
        inFlight.current -= 1;
        settled(entry);
        created(rowId, entry);
      },
      // A failed create is already a store notice, so the rejection stops here.
      () => {
        inFlight.current -= 1;
        entry.typed.stop();
        settled(entry);
      },
    );
  };
  const enqueue = (entry: PendingEntry) => {
    const behind = inFlight.current > 0;
    inFlight.current += 1;
    queue.current = behind ? queue.current.then(() => send(entry)) : send(entry);
  };
  const busyNow = () => inFlight.current > 0;
  /** Now, or once everything on the wire has landed. */
  const afterQueue = (run: () => void) => {
    if (busyNow()) void queue.current.then(run);
    else run();
  };
  return { enqueue, afterQueue, busyNow };
}

export function usePendingRows(dbRef: DbRef, handlers: PendingHandlers) {
  const [pending, setPending] = useState<readonly PendingEntry[]>([]);
  const entries = useRef<readonly PendingEntry[]>([]);

  const show = useCallback((next: readonly PendingEntry[]) => {
    entries.current = next;
    setPending(next);
  }, []);
  const drop = (entry: PendingEntry) => show(entries.current.filter((e) => e.key !== entry.key));
  useEffect(() => () => entries.current.forEach((e) => e.typed.stop()), []);

  const { enqueue, afterQueue, busyNow } = useCreateQueue(dbRef, drop, (rowId, entry) => handlers.created(rowId, entry, entry.draft || entries.current.some((e) => e.draft)));
  const startDraft = (from: DraftSource) => show([...entries.current, draftAfter(from)]);

  const sendDraft = (entry: PendingEntry) => {
    if (entry.typed.text === "") drop(entry);
    else enqueue(entry);
  };

  /** Enter, Escape or blur in a pending row. */
  const submit = useStableCallback((entry: PendingEntry, how: DoneHow) => {
    const { typed } = entry;
    if (typed.commit || !entries.current.includes(entry)) return;
    const goOn = how === "enter" && entry.chain && typed.text !== "";
    typed.commit = true;
    typed.how = how;
    typed.stop();
    if (entry.draft) sendDraft(entry);
    // The same entries again: the input turns read-only.
    if (goOn) startDraft(entry);
    else show([...entries.current]);
    if (entry.draft && !goOn && how !== "blur") afterQueue(handlers.closed);
  });

  /** Sends a new row at once; ignored while another is on the wire. */
  const add = (target: Pick<PendingEntry, "slot" | "afterRowId" | "props" | "chain">) => {
    if (busyNow()) return;
    for (const open of entries.current) if (open.draft) submit(open, "blur");
    const entry: PendingEntry = { ...target, key: ++nextKey, draft: false, typed: startTypeAhead() };
    enqueue(entry);
    show([...entries.current, entry]);
  };

  /** The pending input changed. */
  const type = useStableCallback((entry: PendingEntry, text: string) => {
    entry.typed.text = text;
  });

  const busy = pending.some((e) => !e.draft || e.typed.commit);
  return { pending, busy, add, submit, type, startDraft };
}
