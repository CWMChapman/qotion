// Which rows of a table are ticked. Local to the view; rows that leave it drop out of the selection.
import { useEffect, useRef, useState } from "react";
import type { RowId } from "@tn/core/contracts";
import { useStableCallback } from "../../../../common/hooks/useStableCallback.ts";

export function useRowSelection(rows: readonly { id: RowId }[]) {
  const [picked, setPicked] = useState<ReadonlySet<RowId>>(new Set());
  const anchor = useRef<RowId | null>(null);
  const order = rows.map((row) => row.id);
  const ids = new Set(order.filter((id) => picked.has(id)));
  const toggle = useStableCallback((rowId: RowId, range: boolean) => {
    const from = anchor.current === null ? -1 : order.indexOf(anchor.current);
    const to = order.indexOf(rowId);
    const next = new Set(ids);
    if (range && from >= 0 && to >= 0) for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(id);
    else if (next.has(rowId)) next.delete(rowId);
    else next.add(rowId);
    anchor.current = rowId;
    setPicked(next);
  });
  const clear = useStableCallback(() => setPicked(new Set()));
  const all = useStableCallback(() => setPicked(new Set(order)));
  const active = ids.size > 0;
  useEffect(() => {
    if (!active) return;
    // A popover or editor handles its own Escape first and marks the event.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !(e.target instanceof HTMLTextAreaElement)) clear();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, clear]);
  return { ids, total: order.length, toggle, clear, all };
}
