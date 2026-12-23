import { describe, expect, it } from "vitest";
import { assertEveryMethodIsOp, isOp, OP, selfOp } from "./index.ts";

describe("workspaces public surface", () => {
  it("exports OP and assertEveryMethodIsOp for later modules' service-coverage tests", () => {
    expect(typeof OP).toBe("symbol");
    expect(() => assertEveryMethodIsOp({ a: async () => 1 })).toThrow("unguarded: a");
    const guarded = selfOp(async () => 1);
    expect(isOp(guarded)).toBe(true);
    expect(() => assertEveryMethodIsOp({ a: guarded })).not.toThrow();
  });
});
