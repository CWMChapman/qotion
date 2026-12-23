import { describe, expect, it } from "vitest";
import { defaultWidth, layoutWidths } from "./useColumnWidths.ts";

const title = (width: number) => ({ isTitle: true, width });
const other = (width: number) => ({ isTitle: false, width });

describe("defaultWidth", () => {
  it("is wider for the title than for other columns", () => {
    expect(defaultWidth({ type: "title" })).toBe(280);
    expect(defaultWidth({ type: "text" })).toBe(200);
  });
});

describe("layoutWidths", () => {
  it("clamps the title and the other columns on a phone", () => {
    expect(layoutWidths([title(505), other(600), other(60)], 390)).toEqual([242, 240, 120]);
    expect(layoutWidths([title(505), other(200)], 320)).toEqual([200, 200]);
    expect(layoutWidths([title(505), other(200)], 768)).toEqual([300, 436]);
  });

  it("stretches the last column to fill a narrow table", () => {
    expect(layoutWidths([title(280), other(60)], 600)).toEqual([300, 268]);
  });

  it("keeps the saved widths on desktop", () => {
    expect(layoutWidths([title(505), other(600), other(60)], 1300)).toEqual([505, 600, 60]);
  });
});
