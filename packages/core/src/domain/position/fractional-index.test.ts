import { describe, expect, it } from "vitest";
import { keyBetween, keysBetween } from "./index.ts";

function createLcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe("keyBetween", () => {
  it("returns 'a0' for (null, null)", () => {
    expect(keyBetween(null, null)).toBe("a0");
  });

  it("throws RangeError when a >= b", () => {
    expect(() => keyBetween("a0", "a0")).toThrow(RangeError);
    expect(() => keyBetween("a1", "a0")).toThrow(RangeError);
    expect(() => keyBetween("b00", "a0")).toThrow(RangeError);
  });

  it("maintains strict < order across 1,000 seeded-LCG random inserts", () => {
    const rand = createLcg(0xdeadbeef);
    const keys: string[] = [];

    for (let i = 0; i < 1000; i++) {
      const idx = Math.floor(rand() * (keys.length + 1));
      const prev = idx > 0 ? (keys[idx - 1] ?? null) : null;
      const next = idx < keys.length ? (keys[idx] ?? null) : null;
      const k = keyBetween(prev, next);
      keys.splice(idx, 0, k);
    }

    expect(keys).toHaveLength(1000);
    for (let i = 1; i < keys.length; i++) {
      const prev = keys[i - 1] ?? "";
      const curr = keys[i] ?? "";
      expect(prev < curr).toBe(true);
    }
  });
});

function expectStrictlyOrdered(keys: string[]): void {
  for (let i = 1; i < keys.length; i++) {
    const prev = keys[i - 1] ?? "";
    const curr = keys[i] ?? "";
    expect(prev < curr).toBe(true);
  }
}

describe("keysBetween", () => {
  it("generates evenly spread keys in strict < order", () => {
    expect(keysBetween(null, null, 0)).toEqual([]);
    expect(keysBetween(null, null, 1)).toEqual(["a0"]);

    const fromNull = keysBetween(null, null, 10);
    expect(fromNull).toHaveLength(10);
    expectStrictlyOrdered(fromNull);

    const before = keysBetween(null, "a0", 5);
    expect(before).toHaveLength(5);
    expectStrictlyOrdered(before);
    expect((before[4] ?? "") < "a0").toBe(true);

    const mid = keysBetween("a0", "a1", 7);
    expect(mid).toHaveLength(7);
    expect("a0" < (mid[0] ?? "")).toBe(true);
    expect((mid[6] ?? "") < "a1").toBe(true);
    expectStrictlyOrdered(mid);
  });

  it("throws RangeError on invalid bounds or negative n", () => {
    expect(() => keysBetween("a1", "a0", 3)).toThrow(RangeError);
    expect(() => keysBetween(null, null, -1)).toThrow(RangeError);
  });
});
