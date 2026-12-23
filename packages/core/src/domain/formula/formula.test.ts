import { PropertyId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import {
  FORMULA_LIMITS,
  FormulaError,
  type FormulaAst,
  type FormulaInput,
  evaluateFormula,
  formulaFromDisplay,
  formulaToDisplay,
  parseFormula,
} from "./index.ts";

const VIEWS_ID = PropertyId.parse("112bd22a-7832-8573-a203-23d59e4e88c6");
const ENGAGEMENTS_ID = PropertyId.parse("618795e6-2ba4-8d8c-a6d0-ff40ab432cf6");
const TITLE_ID = PropertyId.parse("afa1bf48-9c43-8146-b344-e84ad64d9658");

const ENGAGEMENT_EXPR = `if(prop("${VIEWS_ID}") > 0, round(prop("${ENGAGEMENTS_ID}") / prop("${VIEWS_ID}") * 10000) / 100, empty)`;

function evalSrc(src: string, values: Record<string, FormulaInput> = {}): ReturnType<typeof evaluateFormula> {
  const ast = parseFormula(src);
  return evaluateFormula(ast, (id) => values[id] ?? null);
}

describe("formula: Turnout %", () => {
  const cases: Array<{ views: number | null; engagements: number | null; expected: number | null }> = [
    { views: 0, engagements: 5, expected: null },
    { views: null, engagements: 5, expected: null },
    { views: 200, engagements: 60, expected: 30 },
    { views: 120000, engagements: 240, expected: 0.2 },
    { views: 2000, engagements: 7, expected: 0.35 },
  ];

  it.each(cases)("views=$views engagements=$engagements -> $expected", ({ views, engagements, expected }) => {
    expect(
      evalSrc(ENGAGEMENT_EXPR, {
        [VIEWS_ID]: views,
        [ENGAGEMENTS_ID]: engagements,
      }),
    ).toBe(expected);
  });
});

describe("formula: operators and functions", () => {
  const cases: Array<{ src: string; expected: number | string | boolean | null }> = [
    { src: "1 + 2 * 3", expected: 7 },
    { src: "(1 + 2) * 3", expected: 9 },
    { src: "-5 + 8", expected: 3 },
    { src: "10 / 0", expected: null },
    { src: '"hi " + "there"', expected: "hi there" },
    { src: "round(3.6)", expected: 4 },
    { src: "abs(-4.5)", expected: 4.5 },
    { src: "min(4, 1, 9)", expected: 1 },
    { src: "max(1, 5, 3)", expected: 5 },
    { src: "empty(0)", expected: true },
    { src: 'empty("")', expected: true },
    { src: "empty(1)", expected: false },
    { src: `if(prop("${VIEWS_ID}") >= 2, "big", "small")`, expected: "big" },
    { src: `prop("${TITLE_ID}")`, expected: "Hello" },
  ];

  it.each(cases)("$src -> $expected", ({ src, expected }) => {
    expect(
      evalSrc(src, {
        [VIEWS_ID]: 3,
        [TITLE_ID]: [{ text: "Hello" }],
      }),
    ).toBe(expected);
  });
});

describe("formula: limits and syntax errors", () => {
  function errorCodeOf(fn: () => unknown): string | undefined {
    try {
      fn();
      return undefined;
    } catch (err) {
      return err instanceof FormulaError ? err.code : "NOT_FORMULA_ERROR";
    }
  }

  const errorCases: Array<{ label: string; src: string; code: FormulaError["code"] }> = [
    { label: "unknown function", src: "bogus(1)", code: "FORMULA_SYNTAX" },
    { label: "unknown bare identifier", src: "foo + 1", code: "FORMULA_SYNTAX" },
    { label: "invalid prop id", src: 'prop("not-a-uuid")', code: "FORMULA_SYNTAX" },
    { label: "empty formula", src: "   ", code: "FORMULA_SYNTAX" },
    { label: "1,001 chars", src: "1".repeat(FORMULA_LIMITS.maxLength + 1), code: "FORMULA_TOO_LONG" },
    {
      label: "nesting 33",
      src: `${"(".repeat(FORMULA_LIMITS.maxDepth + 1)}1${")".repeat(FORMULA_LIMITS.maxDepth + 1)}`,
      code: "FORMULA_TOO_DEEP",
    },
    {
      label: "501 nodes",
      src: Array.from({ length: 251 }, () => "1").join("+"),
      code: "FORMULA_TOO_LARGE",
    },
  ];

  it.each(errorCases)("$label -> $code", ({ src, code }) => {
    expect(errorCodeOf(() => parseFormula(src))).toBe(code);
  });

  it("allows boundary values: 1,000 chars, nesting 32, 500 nodes", () => {
    const maxLenSrc = `"${"a".repeat(FORMULA_LIMITS.maxLength - 2)}"`;
    expect(maxLenSrc.length).toBe(1000);
    expect(evalSrc(maxLenSrc)).toBe("a".repeat(998));

    const maxDepthSrc = `${"(".repeat(FORMULA_LIMITS.maxDepth)}1${")".repeat(FORMULA_LIMITS.maxDepth)}`;
    expect(evalSrc(maxDepthSrc)).toBe(1);

    // 250 literals + 249 binary ops = 499 nodes (< 500)
    const underNodesSrc = Array.from({ length: 250 }, () => "1").join("+");
    expect(evalSrc(underNodesSrc)).toBe(250);
  });

  it("enforces evaluation step budget", () => {
    let ast: FormulaAst = { k: "lit", v: 1 };
    // Balanced binary tree of depth 14 has 2^14 - 1 = 16,383 nodes (> 10,000 steps) without deep recursion.
    for (let i = 0; i < 14; i++) {
      ast = { k: "bin", op: "+", a: ast, b: ast };
    }
    expect(errorCodeOf(() => evaluateFormula(ast, () => null))).toBe("FORMULA_BUDGET");
  });
});

describe("formula: display round trip", () => {
  const names = new Map<PropertyId, string>([
    [VIEWS_ID, "Invites"],
    [ENGAGEMENTS_ID, "Attendees"],
  ]);
  const ids = new Map<string, PropertyId>([
    ["Invites", VIEWS_ID],
    ["Attendees", ENGAGEMENTS_ID],
  ]);

  it("converts between stored ids and display names", () => {
    const display = formulaToDisplay(ENGAGEMENT_EXPR, (id) => names.get(id));
    expect(display).toBe('if(prop("Invites") > 0, round(prop("Attendees") / prop("Invites") * 10000) / 100, empty)');
    const stored = formulaFromDisplay(display, (name) => ids.get(name));
    expect(stored).toBe(ENGAGEMENT_EXPR);
  });

  it("throws FORMULA_SYNTAX on unknown display property name", () => {
    expect(() => formulaFromDisplay('prop("Missing")', (name) => ids.get(name))).toThrowError(FormulaError);
    try {
      formulaFromDisplay('prop("Missing")', (name) => ids.get(name));
    } catch (err) {
      expect(err).toBeInstanceOf(FormulaError);
      expect((err as FormulaError).code).toBe("FORMULA_SYNTAX");
    }
  });

  it("throws FORMULA_TOO_LONG when stored form exceeds maxLength", () => {
    const display = Array.from({ length: 100 }, () => 'prop("A")').join("+");
    expect(display.length).toBeLessThanOrEqual(FORMULA_LIMITS.maxLength);
    let code: FormulaError["code"] | undefined;
    try {
      formulaFromDisplay(display, (name) => (name === "A" ? VIEWS_ID : undefined));
    } catch (err) {
      if (err instanceof FormulaError) code = err.code;
    }
    expect(code).toBe("FORMULA_TOO_LONG");
  });
});
