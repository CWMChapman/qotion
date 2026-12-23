import { describe, expect, it } from "vitest";
import { containsPattern, lastPrefixToken, needsSubstring, substringNeedle } from "./tokens.ts";

describe("lastPrefixToken", () => {
  it.each([
    { q: "laun", expected: "laun" },
    { q: "  project laun  ", expected: "laun" },
    { q: "café", expected: "café" },
    { q: "v2", expected: "v2" },
    { q: "a", expected: null },
    { q: "", expected: null },
    { q: "   ", expected: null },
    { q: "foo -bar", expected: null },
    { q: 'foo "bar"', expected: null },
    { q: "foo!", expected: null },
    { q: "a:b", expected: null },
  ])("returns $expected for $q", ({ q, expected }) => {
    expect(lastPrefixToken(q)).toBe(expected);
  });
});

describe("substring matching", () => {
  it.each(["テキスト", "東京", "서울", "ไทย", "🚀", "a 🚀", "→", "->", "%"])("is needed for %s", (q) => {
    expect(needsSubstring(q)).toBe(true);
  });

  it.each(["launch", "café", "שלום", "c++", "v2 plan", "-foo", "  "])("is not needed for %s", (q) => {
    expect(needsSubstring(q)).toBe(false);
  });

  it("escapes LIKE wildcards and caps the needle by code points", () => {
    expect(containsPattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
    expect(substringNeedle(`  ${"🚀".repeat(150)} `)).toBe("🚀".repeat(100));
  });
});
