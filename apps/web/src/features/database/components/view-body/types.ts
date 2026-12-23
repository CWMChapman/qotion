import { createContext } from "react";
import type { RowId, ViewConfigParsed } from "@tn/core/contracts";
import type { QueryContext, Schema } from "@tn/core/domain";
import type { DbRef } from "../../selectors.ts";

/** Props of the view body. The view itself is read from the store by `dbRef`. */
export interface ViewBodyProps {
  dbRef: DbRef;
  onOpen: (rowId: RowId) => void;
}

/** Props of the table, board and calendar renderers: the body has already read and parsed the view. */
export interface ViewRendererProps extends ViewBodyProps {
  config: ViewConfigParsed;
  schema: Schema;
  ctx: QueryContext;
}

/** Which row the peek shows. A store, not a value, so only the rows that gain or lose the mark re-render. */
export interface PeekedRowStore {
  get(): string | null;
  set(rowId: string | null): void;
  subscribe(onChange: () => void): () => void;
}

export function createPeekedRowStore(initial: string | null): PeekedRowStore {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (rowId) => {
      if (rowId === current) return;
      current = rowId;
      for (const listener of listeners) listener();
    },
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

export const PeekedRowContext = createContext<PeekedRowStore>(createPeekedRowStore(null));
