import { PropertyDef, PropertyId, RowId, CollectionId } from "@tn/core/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROLLUP_DEBOUNCE_MS, type RollupState, createRollupRefresh, staleRollups } from "./rollupRefresh.ts";

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [source, target] = [CollectionId.parse(id(1)), CollectionId.parse(id(2))];
const [relation, rollup] = [PropertyId.parse(id(3)), PropertyId.parse(id(4))];
const [a1, a2, b1, b2] = [RowId.parse(id(11)), RowId.parse(id(12)), RowId.parse(id(21)), RowId.parse(id(22))];

const state: RollupState = {
  properties: {
    [source]: [
      PropertyDef.parse({ v: 1, id: relation, name: "R", type: "relation", config: { targetCollectionId: target } }),
      PropertyDef.parse({ v: 1, id: rollup, name: "T", type: "rollup", config: { rollupVersion: 1, relationPropertyId: relation, targetPropertyId: PropertyId.parse(id(5)), function: "sum" } }),
    ],
    [target]: [],
  },
  rowIdsByCollection: { [source]: [a1, a2], [target]: [b1, b2] },
  rows: { [a1]: { props: { [relation]: [b1] } }, [a2]: { props: {} } },
};

const updated = (collectionId: string, rowId: string, changedIds: string[] = []) => ({ event: "row.updated", collectionId, rowId, changedIds }) as never;
const stale = (e: never) => staleRollups(state, e).flatMap((s) => s.ids);

describe("rollup refresh", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("picks the rows an event can have changed", () => {
    expect(stale(updated(target, b1))).toEqual([a1]);
    expect(stale(updated(target, b2))).toEqual([]);
    expect(stale(updated(source, a2, [relation]))).toEqual([a2]);
    expect(stale(updated(source, a2, ["other"]))).toEqual([]);
    expect(stale({ event: "row.created", collectionId: source, rowId: a2 } as never)).toEqual([a2]);
    expect(stale({ event: "page.trashed", pageId: b1, pageIds: [] } as never)).toEqual([a1]);
    expect(stale({ event: "page.restored", pageId: target, pageIds: [] } as never)).toEqual([a1, a2]);
    expect(stale({ event: "property.updated", collectionId: target } as never)).toEqual([a1, a2]);
    expect(stale({ event: "property.updated", collectionId: id(99) } as never)).toEqual([]);
  });

  it("reads once after the burst, and not at all offline", () => {
    const read = vi.fn();
    let online = true;
    const onEvent = createRollupRefresh({ state: () => state, read, online: () => online });
    onEvent(updated(target, b1));
    onEvent(updated(source, a2, [relation]));
    expect(read).not.toHaveBeenCalled();
    vi.advanceTimersByTime(ROLLUP_DEBOUNCE_MS);
    expect(read).toHaveBeenCalledExactlyOnceWith(source, [a1, a2]);
    online = false;
    onEvent(updated(target, b1));
    vi.advanceTimersByTime(ROLLUP_DEBOUNCE_MS);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
