import { describe, expect, it } from "vitest";
import { findHealTarget, healNeighbourhood } from "./heal-rule.ts";

const page = (...texts: string[]) => texts.map((text, i) => ({ id: `b${i}`, text }));
const at = (blockIdx: number, offset: number) => ({ blockIdx, offset });
const heal = (texts: string[], neighbourhood: string[], quote: string) =>
  findHealTarget({ blocks: page(...texts), neighbourhood, quote });

describe("findHealTarget", () => {
  it("takes the unique neighbourhood match, even when the page has another", () => {
    expect(heal(["say TODO here", "x", "TODO"], ["b0"], "TODO")).toEqual({ from: at(0, 4), to: at(0, 8) });
  });

  it("refuses a duplicate in the neighbourhood, overlaps included", () => {
    expect(heal(["TODO", "TODO"], ["b0", "b1"], "TODO")).toEqual({ refused: "ambiguous" });
    expect(heal(["aaa"], ["b0"], "aa")).toEqual({ refused: "ambiguous" });
  });

  it("searches the whole page only for 12+ characters", () => {
    expect(heal(["x", "y", "a long enough quote"], ["b0"], "long enough quote")).toEqual({
      from: at(2, 2),
      to: at(2, 19),
    });
    expect(heal(["x", "long enough quote", "long enough quote"], ["b0"], "long enough quote")).toEqual({
      refused: "ambiguous",
    });
    expect(heal(["x", "y"], ["b0"], "long enough quote")).toEqual({ refused: "none" });
    expect(heal(["x", "y", "short one"], ["b0"], "short one   ")).toEqual({ refused: "short" });
  });

  it("matches across adjacent blocks joined by a newline", () => {
    expect(heal(["Hello wor", "ld again"], ["b0", "b1"], "wor\nld")).toEqual({ from: at(0, 6), to: at(1, 2) });
  });

  it("never joins candidate blocks that are not adjacent in the document", () => {
    expect(heal(["end of", "between", "the start"], ["b0", "b2"], "of\nthe")).toEqual({ refused: "short" });
  });

  it("finds a quote that a split or a merge moved a block boundary in", () => {
    expect(heal(["say bravo charlie ", "delta now"], ["b0", "b1"], "bravo charlie delta")).toEqual({
      from: at(0, 4),
      to: at(1, 5),
    });
    expect(heal(["end offirst words"], ["b0"], "of\nfirst")).toEqual({ from: at(0, 4), to: at(0, 11) });
    expect(heal(["ab", "cd"], ["b0", "b1"], "cd")).toEqual({ from: at(1, 0), to: at(1, 2) });
    expect(heal(["x", "one two ", "three"], ["b0"], "one two three")).toEqual({ refused: "none" });
  });

  it("widens the seed blocks by one on each side in document order", () => {
    const blocks = page("0", "1", "2", "3", "4", "5", "6");
    expect(healNeighbourhood(blocks, ["b1", "b5", "gone"])).toEqual(["b0", "b1", "b2", "b4", "b5", "b6"]);
  });
});
