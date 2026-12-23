import { type RefObject, useContext, useEffect, useSyncExternalStore } from "react";
import type { RowId } from "@tn/core/contracts";
import { PeekedRowContext } from "./types.ts";

/** Whether the card's row is the one open in the peek; a card that becomes it is scrolled into view. */
export function usePeekedMark(rowId: RowId, card: RefObject<HTMLElement | null>): boolean {
  const store = useContext(PeekedRowContext);
  const peeked = useSyncExternalStore(store.subscribe, () => store.get() === rowId);
  useEffect(() => {
    if (peeked) card.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [peeked, card]);
  return peeked;
}
