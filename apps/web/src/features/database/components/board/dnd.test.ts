import { describe, expect, it } from "vitest";
import type { PropertyId, RowId } from "@tn/core/contracts";
import type { Group } from "@tn/core/domain";
import { type BoardDrag, type DropTarget, dropMark, planDrop } from "./dnd.ts";

const [A, B, C] = ["a", "b", "c"] as unknown as [RowId, RowId, RowId];
const TAG = "tag" as PropertyId;
const group = (key: string, ids: RowId[]): Group => ({ key, rows: ids.map((id) => ({ id })) }) as unknown as Group;
const groups = [group("todo", [A, B, C]), group("done", []), group("__empty", [])];
const plan = (rowId: RowId, target: DropTarget, sorted = false) => planDrop({ groups, rowId, target, propertyId: TAG, sorted });

describe("planDrop", () => {
  it("writes nothing for a drop back into the card's own gap, but moves one gap further", () => {
    for (const [index, id] of [A, B, C].entries()) expect(plan(id, { key: "todo", index })).toEqual({ kind: "none" });
    expect(plan(B, { key: "todo", index: 2 })).toEqual({ kind: "move", request: { afterRowId: C, beforeRowId: null } });
    expect(plan(B, { key: "todo", index: 0 }, true)).toEqual({ kind: "confirm", request: { afterRowId: null, beforeRowId: A } });
  });

  it("only sets the value when the target column is empty", () => {
    expect(plan(A, { key: "done", index: 0 })).toEqual({ kind: "patch", props: { [TAG]: "done" } });
  });

  it("writes null for the No value column", () => {
    expect(plan(A, { key: "__empty", index: 0 })).toEqual({ kind: "patch", props: { [TAG]: null } });
  });
});

describe("dropMark", () => {
  const mark = (dragId: RowId | null, over: DropTarget | null) => dropMark(groups[0]!, { dragId, over } as BoardDrag);

  it("marks the card at the gap, else below the last one, counting without the dragged card", () => {
    expect(mark(A, { key: "todo", index: 0 })).toEqual({ rowId: B, mark: "drop-before" });
    expect(mark(C, { key: "todo", index: 2 })).toEqual({ rowId: B, mark: "drop-after" });
  });

  it("marks nothing without a drag, over another column, or with no other card", () => {
    expect(mark(null, { key: "todo", index: 0 })).toBeUndefined();
    expect(mark(A, { key: "done", index: 0 })).toBeUndefined();
    expect(dropMark(group("solo", [A]), { dragId: A, over: { key: "solo", index: 0 } } as BoardDrag)).toBeUndefined();
  });
});
