import type { PropertyDefParsed, PropertyId } from "@tn/core/contracts";
import { parseFormula, type FormulaAst } from "@tn/core/domain";

function collectRefs(ast: FormulaAst, out: Set<PropertyId>): void {
  switch (ast.k) {
    case "lit":
      return;
    case "prop":
      out.add(ast.id);
      return;
    case "neg":
      collectRefs(ast.a, out);
      return;
    case "bin":
      collectRefs(ast.a, out);
      collectRefs(ast.b, out);
      return;
    case "call":
      for (const arg of ast.args) collectRefs(arg, out);
      return;
  }
}

function formulaRefs(expression: string): Set<PropertyId> {
  const refs = new Set<PropertyId>();
  try {
    collectRefs(parseFormula(expression), refs);
  } catch {
    return refs;
  }
  return refs;
}

function hasCycleFrom(
  node: PropertyId,
  graph: ReadonlyMap<PropertyId, ReadonlySet<PropertyId>>,
  state: Map<PropertyId, 1 | 2>,
): boolean {
  const cur = state.get(node);
  if (cur === 1) return true;
  if (cur === 2) return false;
  state.set(node, 1);
  const deps = graph.get(node);
  if (deps !== undefined) {
    for (const dep of deps) {
      if (hasCycleFrom(dep, graph, state)) return true;
    }
  }
  state.set(node, 2);
  return false;
}

/** Returns `true` if any formula property in `defs` has a cyclic `prop("<id>")` dependency. */
export function hasFormulaCycle(defs: readonly PropertyDefParsed[]): boolean {
  const graph = new Map<PropertyId, Set<PropertyId>>();
  for (const def of defs) {
    if (def.type !== "formula") continue;
    graph.set(def.id, formulaRefs(def.config.expression));
  }
  const state = new Map<PropertyId, 1 | 2>();
  for (const id of graph.keys()) {
    if (hasCycleFrom(id, graph, state)) return true;
  }
  return false;
}
