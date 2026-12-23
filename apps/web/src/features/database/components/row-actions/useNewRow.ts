// "New page" inside a view: shows a pending row at the target slot at once, creates it, then hands the typing
// to the real row's title input. Views without a pending row buffer the keys at the document until then.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RowId, RowProps } from "@tn/core/contracts";
import { richTextFromPlain } from "@tn/core/domain";
import { useStableCallback } from "../../../../common/hooks/useStableCallback.ts";
import { databaseActions, databaseSelectors, databaseStore } from "../../store.ts";
import type { DbRef } from "../../selectors.ts";
import { type DoneHow, endTypeAhead, holdTypeAhead } from "./typeAhead.ts";
import { type PendingEntry, usePendingRows } from "./usePendingRows.ts";

export type { DoneHow } from "./typeAhead.ts";
export type { PendingEntry } from "./usePendingRows.ts";

export interface NewRowTarget {
  afterRowId?: RowId | null;
  slot?: string;
  chain?: boolean;
}

export interface NewRow {
  editingId: RowId | null;
  pending: readonly PendingEntry[];
  /** A create is on the wire: "New page" buttons ignore clicks. */
  busy: boolean;
  /** The pressed button is blurred so a following Enter cannot press it again. */
  create: (props: RowProps, button: HTMLElement, target?: NewRowTarget) => void;
  submit: (entry: PendingEntry, how: DoneHow) => void;
  type: (entry: PendingEntry, text: string) => void;
  /** The title input of the editing row finished with `value`. */
  done: (how?: DoneHow, value?: string) => void;
}

type Origin = Pick<PendingEntry, "slot" | "props" | "chain"> & { rowId: RowId };

/** Moves focus to a row's title cell, unless the user has focused something else. */
function useTitleFocus() {
  const [target, setTarget] = useState<{ rowId: RowId } | null>(null);
  const last = useRef<RowId | null>(null);
  /** The view the last button was in: the same row can be on the page twice. */
  const scope = useRef<ParentNode | null>(null);
  useLayoutEffect(() => {
    if (target === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const cell = (scope.current ?? document).querySelector<HTMLElement>(`[data-row-id="${target.rowId}"] [data-col="0"]`);
    (cell?.querySelector<HTMLElement>(".editable[tabindex]") ?? cell)?.focus();
  }, [target]);
  return { last, scope, focus: (rowId: RowId) => setTarget({ rowId }) };
}

export function useNewRow(dbRef: DbRef): NewRow {
  const [editingId, setEditingId] = useState<RowId | null>(null);
  const origin = useRef<Origin | null>(null);
  const title = useTitleFocus();

  // Runs after the new row's input mounted. If none did (the view does not show the row), stop taking keys.
  useEffect(() => {
    if (editingId !== null) endTypeAhead(editingId);
  }, [editingId]);

  const saveTitle = (rowId: RowId, text: string) => {
    const def = databaseSelectors.properties(databaseStore.getState(), dbRef.collectionId).find((d) => d.type === "title");
    if (def !== undefined && text !== "") databaseActions.patchRow(rowId, { [def.id]: richTextFromPlain(text) });
  };

  const rows = usePendingRows(dbRef, {
    created: (rowId, { typed, slot, props, chain }, movedOn) => {
      title.last.current = rowId;
      if (!typed.commit) {
        holdTypeAhead(rowId, typed);
        origin.current = { rowId, slot, props, chain };
        setEditingId(rowId);
        return;
      }
      typed.stop();
      saveTitle(rowId, typed.text);
      if (!movedOn && typed.how !== "blur") title.focus(rowId);
    },
    closed: () => {
      if (title.last.current !== null) title.focus(title.last.current);
    },
  });

  const create = (props: RowProps, button: HTMLElement, target: NewRowTarget = {}) => {
    button.blur();
    title.scope.current = button.closest(".table-scroll, .board, .calendar");
    rows.add({ props, slot: target.slot ?? "", afterRowId: target.afterRowId, chain: target.chain ?? false });
  };

  const done = useStableCallback((how?: DoneHow, value?: string) => {
    const from = origin.current;
    origin.current = null;
    setEditingId(null);
    if (from === null || how === undefined || how === "blur") return;
    title.last.current = from.rowId;
    if (how === "enter" && from.chain && value !== "") rows.startDraft(from);
    else title.focus(from.rowId);
  });

  return { editingId, pending: rows.pending, busy: rows.busy, create, submit: rows.submit, type: rows.type, done };
}
