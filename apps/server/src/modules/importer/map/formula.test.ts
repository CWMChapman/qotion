import { PropertyId } from "@tn/core/contracts";
import { evaluateFormula, parseFormula } from "@tn/core/domain";
import { describe, expect, it } from "vitest";
import { mapFormula } from "./formula.ts";

const VIEWS = PropertyId.parse("112bd22a-7832-8573-a203-23d59e4e88c6");
const ENGAGEMENTS = PropertyId.parse("618795e6-2ba4-8d8c-a6d0-ff40ab432cf6");

const idOf = (name: string): PropertyId | undefined =>
  name === "Invites" ? VIEWS : name === "Attendees" ? ENGAGEMENTS : undefined;

const ENGAGEMENT_DISPLAY = 'if(prop("Invites") > 0, round(prop("Attendees") / prop("Invites") * 10000) / 100, empty)';

describe("mapFormula: Turnout %", () => {
  it("maps display names to stored property ids", () => {
    const result = mapFormula(ENGAGEMENT_DISPLAY, idOf);
    expect(result).toEqual({
      ok: true,
      expression: `if(prop("${VIEWS}") > 0, round(prop("${ENGAGEMENTS}") / prop("${VIEWS}") * 10000) / 100, empty)`,
    });
  });

  it("evaluates to 0.26 for Views=20000, Attendees=52", () => {
    const result = mapFormula(ENGAGEMENT_DISPLAY, idOf);
    if (!result.ok) throw new Error(result.detail);
    const values = new Map<string, number>([
      [VIEWS, 20000],
      [ENGAGEMENTS, 52],
    ]);
    expect(evaluateFormula(parseFormula(result.expression), (id) => values.get(id) ?? null)).toBe(0.26);
  });
});

describe("mapFormula: unsupported", () => {
  it.each([
    ["unknown property", 'prop("Missing") * 2'],
    ["function outside the formula grammar", 'concat(prop("Invites"), "x")'],
  ])("%s is reported, not mapped", (_label, src) => {
    const result = mapFormula(src, idOf);
    expect(result.ok).toBe(false);
  });
});
