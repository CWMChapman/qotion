import { describe, expect, it } from "vitest";
import { MAX_BYTES_PER_SECOND, MAX_MESSAGES_PER_SECOND, createInboundBudget } from "./limits.ts";

describe("createInboundBudget", () => {
  it("allows exactly the per-second message budget, then refuses", () => {
    const budget = createInboundBudget(() => 0);
    for (let i = 0; i < MAX_MESSAGES_PER_SECOND; i += 1) expect(budget.take(1)).toBe(true);
    expect(budget.take(1)).toBe(false);
  });

  it("allows exactly the per-second byte budget, then refuses", () => {
    const budget = createInboundBudget(() => 0);
    expect(budget.take(MAX_BYTES_PER_SECOND)).toBe(true);
    expect(budget.take(1)).toBe(false);
  });

  it("starts a fresh window after a second", () => {
    let now = 0;
    const budget = createInboundBudget(() => now);
    expect(budget.take(MAX_BYTES_PER_SECOND + 1)).toBe(false);
    now = 999;
    expect(budget.take(1)).toBe(false);
    now = 1000;
    expect(budget.take(MAX_BYTES_PER_SECOND)).toBe(true);
  });
});
