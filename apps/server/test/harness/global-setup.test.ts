import { describe, expect, it } from "vitest";
import { assertTestDatabase } from "./global-setup.ts";

describe("assertTestDatabase", () => {
  it.each([
    ["tn_v1_s1", true],
    ["app_test", true],
    ["postgres", false],
    ["qotion", false],
  ])("%s → allowed: %s", (name, allowed) => {
    const url = `postgres://tn:tn@127.0.0.1:55432/${name}`;
    if (allowed) {
      expect(assertTestDatabase(url)).toBe(name);
    } else {
      expect(() => assertTestDatabase(url)).toThrow(/Refusing to reset database/);
    }
  });
});
