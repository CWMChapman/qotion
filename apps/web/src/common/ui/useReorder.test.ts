import { describe, expect, it } from "vitest";
import { dropIndex, movedBy, reorderKeyTarget } from "./useReorder.ts";

const rects = [0, 40, 80].map((top) => ({ top, height: 40 }));

describe("dropIndex", () => {
  it.each([
    [-5, 0],
    [10, 0],
    [25, 1],
    [70, 2],
    [500, 3],
  ])("a pointer at %i lands at %i", (y, expected) => {
    expect(dropIndex(rects, y)).toBe(expected);
  });

  it("an empty list is always 0", () => {
    expect(dropIndex([], 30)).toBe(0);
  });
});

describe("movedBy", () => {
  it.each([
    [0, 2, ["b", "c", "a"]],
    [2, 0, ["c", "a", "b"]],
    [1, 1, ["a", "b", "c"]],
    [1, 9, ["a", "b", "c"]],
  ])("moves %i to %i", (from, to, expected) => {
    const list = ["a", "b", "c"];
    expect(movedBy(list, from, to)).toEqual(expected);
    expect(list).toEqual(["a", "b", "c"]);
  });
});

describe("reorderKeyTarget", () => {
  it("maps Alt+Up and Alt+Down to the neighbouring place", () => {
    expect(reorderKeyTarget({ altKey: true, key: "ArrowUp" }, 3)).toBe(2);
    expect(reorderKeyTarget({ altKey: true, key: "ArrowDown" }, 3)).toBe(4);
  });

  it("ignores plain arrows and other keys", () => {
    expect(reorderKeyTarget({ altKey: false, key: "ArrowDown" }, 3)).toBeNull();
    expect(reorderKeyTarget({ altKey: true, key: "Enter" }, 3)).toBeNull();
  });
});
