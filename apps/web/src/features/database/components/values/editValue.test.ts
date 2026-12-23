// @vitest-environment jsdom
import type { PropertyId, RowId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { undoStack } from "../../../../common/undo/index.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import { editValue } from "./editValue.ts";

const ROW = "row" as RowId;
const PROP = "prop" as PropertyId;

describe("editValue", () => {
  afterEach(() => {
    undoStack.clear();
    vi.restoreAllMocks();
  });

  it("is taken back by one undo, to the value shown before", async () => {
    let value = "before";
    vi.spyOn(databaseStore, "getState").mockImplementation(() => ({ rows: { [ROW]: { value } } }) as never);
    const patch = vi.spyOn(databaseActions, "patchRow").mockImplementation((_row, props) => {
      value = props[PROP] as unknown as string;
    });
    editValue(ROW, PROP, { before: "before" as never, next: "after" as never });
    await undoStack.undoLast();
    expect(patch).toHaveBeenLastCalledWith(ROW, { [PROP]: "before" });
    expect(undoStack.undoLast()).toBeNull();
  });

  it("offers no undo when the store refused the write", () => {
    const rows = { [ROW]: {} };
    vi.spyOn(databaseStore, "getState").mockImplementation(() => ({ rows }) as never);
    vi.spyOn(databaseActions, "patchRow").mockImplementation(() => undefined);
    editValue(ROW, PROP, { before: null, next: "after" as never });
    expect(undoStack.undoLast()).toBeNull();
  });
});
