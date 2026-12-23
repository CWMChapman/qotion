import { describe, expect, it } from "vitest";
import { parseNumberInput } from "./parseNumber.ts";

describe("parseNumberInput", () => {
  it("reads plain, grouped, decimal and exponent numbers", () => {
    expect(parseNumberInput(" 1,000 ", "number")).toEqual({ value: 1000 });
    expect(parseNumberInput("-12,345.6", "number_with_commas")).toEqual({ value: -12345.6 });
    expect(parseNumberInput("1.5e+3", "number")).toEqual({ value: 1500 });
    expect(Object.is(parseNumberInput("-0", "number").value, 0)).toBe(true);
  });

  it("rejects anything that would be stored as a different number", () => {
    for (const text of ["1,5", "1.000,5", "1,,2", "0x10", "١٢", "1e400", "", "%"]) {
      expect(parseNumberInput(text, "number"), text).toEqual({ error: "Not a number" });
    }
  });

  it("accepts a trailing % only in a percent column", () => {
    expect(parseNumberInput("50%", "percent")).toEqual({ value: 50 });
    expect(parseNumberInput("50%", "number")).toEqual({ error: "Not a number" });
  });
});
