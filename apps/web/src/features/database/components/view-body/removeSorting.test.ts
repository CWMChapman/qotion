import { type PropertyId, type RowId, type ViewConfigParsed, type ViewId, parsePropertyDef } from "@tn/core/contracts";
import { schemaOf } from "@tn/core/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { databaseActions } from "../../store.ts";
import { removeSorting } from "./removeSorting.ts";

const id = (n: number) => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const LIVE = id(1) as PropertyId;
const GONE = id(2) as PropertyId;

describe("removing the sort for a manual reorder", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the sort on a deleted property saved, before and after undo", () => {
    const schema = schemaOf([parsePropertyDef({ v: 1, id: LIVE, name: "Num", type: "number", config: {} })]);
    const live = { propertyId: LIVE, direction: "ascending" as const };
    const hidden = { propertyId: GONE, direction: "descending" as const };
    let stored = { sorts: [live, hidden] } as unknown as ViewConfigParsed;
    vi.spyOn(databaseActions, "updateView").mockImplementation((_view, change) => void (stored = change(stored)));

    const restore = removeSorting(id(3) as ViewId, { config: { sorts: [live] } as unknown as ViewConfigParsed, schema }, id(4) as RowId);
    expect(stored.sorts).toEqual([hidden]);
    void restore.run();
    expect(stored.sorts).toEqual([live, hidden]);
  });
});
