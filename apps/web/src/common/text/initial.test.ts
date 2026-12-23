import { describe, expect, it } from "vitest";
import { initialOf } from "./initial.ts";

describe("initialOf", () => {
  it.each([
    ["🚀 Rocket", "🚀"],
    ["👨‍👩‍👧‍👦 Family", "👨‍👩‍👧‍👦"],
    ["é", "É"],
    ["  general", "G"],
    ["", "?"],
  ])("takes the first grapheme of %j", (name, expected) => {
    expect(initialOf(name, "?")).toBe(expected);
  });
});
