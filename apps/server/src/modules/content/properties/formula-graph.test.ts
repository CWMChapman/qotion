import { PropertyId, type PropertyDef } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { hasFormulaCycle } from "./formula-graph.ts";

const A = PropertyId.parse("01950000-0000-7000-8000-000000000001");
const B = PropertyId.parse("01950000-0000-7000-8000-000000000002");
const C = PropertyId.parse("01950000-0000-7000-8000-000000000003");
const NUM = PropertyId.parse("01950000-0000-7000-8000-000000000004");

const formula = (id: PropertyId, expression: string): PropertyDef => ({
  v: 1,
  id,
  name: `F_${id.slice(-1)}`,
  type: "formula",
  config: { formulaVersion: 1, expression },
});

const numDef: PropertyDef = { v: 1, id: NUM, name: "N", type: "number", config: { format: "number" } };

describe("hasFormulaCycle", () => {
  it("detects an A -> B -> A cycle", () => {
    expect(hasFormulaCycle([formula(A, `prop("${B}") + 1`), formula(B, `prop("${A}") * 2`)])).toBe(true);
  });

  it("detects a self-cycle A -> A", () => {
    expect(hasFormulaCycle([formula(A, `prop("${A}") + 1`)])).toBe(true);
  });

  it("allows acyclic chains A -> B -> NUM", () => {
    expect(hasFormulaCycle([numDef, formula(B, `prop("${NUM}") + 1`), formula(A, `prop("${B}") * 2`)])).toBe(false);
  });

  it("allows diamond DAGs without cycles", () => {
    expect(
      hasFormulaCycle([
        numDef,
        formula(B, `prop("${NUM}") + 1`),
        formula(C, `prop("${NUM}") + 2`),
        formula(A, `prop("${B}") + prop("${C}")`),
      ]),
    ).toBe(false);
  });
});
