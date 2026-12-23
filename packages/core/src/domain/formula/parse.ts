import { PropertyId } from "@tn/core/contracts";
import { FORMULA_LIMITS, FormulaError, type Tok, tokenize } from "./tokenize.ts";

export type FormulaFn = "if" | "round" | "abs" | "min" | "max" | "empty";
export type FormulaBinOp = "+" | "-" | "*" | "/" | ">" | "<" | ">=" | "<=" | "==" | "!=";

export type FormulaAst =
  | { k: "lit"; v: number | string | null }
  | { k: "prop"; id: PropertyId }
  | { k: "call"; fn: FormulaFn; args: FormulaAst[] }
  | { k: "bin"; op: FormulaBinOp; a: FormulaAst; b: FormulaAst }
  | { k: "neg"; a: FormulaAst };

const FN_ARITY: Readonly<Record<FormulaFn, { min: number; max: number }>> = {
  if: { min: 2, max: 3 },
  round: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  min: { min: 1, max: 64 },
  max: { min: 1, max: 64 },
  empty: { min: 1, max: 1 },
};

function asFn(name: string): FormulaFn | undefined {
  switch (name) {
    case "if":
    case "round":
    case "abs":
    case "min":
    case "max":
    case "empty":
      return name;
    default:
      return undefined;
  }
}

function asMulOp(v: string): "*" | "/" | undefined {
  return v === "*" || v === "/" ? v : undefined;
}

function asAddOp(v: string): "+" | "-" | undefined {
  return v === "+" || v === "-" ? v : undefined;
}

function asCmpOp(v: string): ">" | "<" | ">=" | "<=" | "==" | "!=" | undefined {
  switch (v) {
    case ">":
    case "<":
    case ">=":
    case "<=":
    case "==":
    case "!=":
      return v;
    default:
      return undefined;
  }
}

interface ParserState {
  toks: Tok[];
  p: number;
  nodes: number;
}

function checkDepth(depth: number): void {
  if (depth > FORMULA_LIMITS.maxDepth) {
    throw new FormulaError("FORMULA_TOO_DEEP", `Formula nesting depth ${depth} exceeds ${FORMULA_LIMITS.maxDepth}`);
  }
}

function trackNode(state: ParserState, node: FormulaAst): FormulaAst {
  state.nodes++;
  if (state.nodes > FORMULA_LIMITS.maxNodes) {
    throw new FormulaError("FORMULA_TOO_LARGE", `Formula exceeds ${FORMULA_LIMITS.maxNodes} AST nodes`);
  }
  return node;
}

function isOp(state: ParserState, v: string): boolean {
  const tok = state.toks[state.p];
  return tok?.t === "op" && tok.v === v;
}

function expectOp(state: ParserState, v: string): void {
  if (!isOp(state, v)) {
    throw new FormulaError("FORMULA_SYNTAX", `Expected "${v}"`);
  }
  state.p++;
}

function parseCallArgs(state: ParserState, depth: number): FormulaAst[] {
  expectOp(state, "(");
  const args: FormulaAst[] = [];
  if (!isOp(state, ")")) {
    args.push(parseComparison(state, depth + 1));
    while (isOp(state, ",")) {
      state.p++;
      args.push(parseComparison(state, depth + 1));
    }
  }
  expectOp(state, ")");
  return args;
}

function parsePropCall(state: ParserState, depth: number): FormulaAst {
  expectOp(state, "(");
  const tok = state.toks[state.p];
  if (!tok || tok.t !== "str") {
    throw new FormulaError("FORMULA_SYNTAX", 'prop() requires a string literal PropertyId');
  }
  state.p++;
  expectOp(state, ")");
  checkDepth(depth + 1);
  const parsed = PropertyId.safeParse(tok.v);
  if (!parsed.success) {
    throw new FormulaError("FORMULA_SYNTAX", `Invalid PropertyId "${tok.v}" in prop()`);
  }
  return trackNode(state, { k: "prop", id: parsed.data });
}

function parseIdent(state: ParserState, name: string, depth: number): FormulaAst {
  if (name === "empty" && !isOp(state, "(")) {
    return trackNode(state, { k: "lit", v: null });
  }
  if (!isOp(state, "(")) {
    throw new FormulaError("FORMULA_SYNTAX", `Unknown identifier "${name}"`);
  }
  if (name === "prop") {
    return parsePropCall(state, depth);
  }
  const fn = asFn(name);
  if (!fn) {
    throw new FormulaError("FORMULA_SYNTAX", `Unknown function "${name}"`);
  }
  const args = parseCallArgs(state, depth);
  const bounds = FN_ARITY[fn];
  if (args.length < bounds.min || args.length > bounds.max) {
    throw new FormulaError("FORMULA_SYNTAX", `Function "${fn}" expects ${bounds.min}..${bounds.max} arguments`);
  }
  return trackNode(state, { k: "call", fn, args });
}

function parsePrimary(state: ParserState, depth: number): FormulaAst {
  checkDepth(depth);
  const tok = state.toks[state.p++];
  if (!tok) {
    throw new FormulaError("FORMULA_SYNTAX", "Unexpected end of formula");
  }
  if (tok.t === "num" || tok.t === "str") {
    return trackNode(state, { k: "lit", v: tok.v });
  }
  if (tok.t === "op" && tok.v === "(") {
    const inner = parseComparison(state, depth + 1);
    expectOp(state, ")");
    return inner;
  }
  if (tok.t === "op" && tok.v === "-") {
    return trackNode(state, { k: "neg", a: parsePrimary(state, depth + 1) });
  }
  if (tok.t === "id") {
    return parseIdent(state, tok.v, depth);
  }
  throw new FormulaError("FORMULA_SYNTAX", `Unexpected token "${tok.v}"`);
}

function parseTerm(state: ParserState, depth: number): FormulaAst {
  let left = parsePrimary(state, depth);
  while (state.p < state.toks.length) {
    const tok = state.toks[state.p];
    const op = tok?.t === "op" ? asMulOp(tok.v) : undefined;
    if (!op) break;
    state.p++;
    left = trackNode(state, { k: "bin", op, a: left, b: parsePrimary(state, depth) });
  }
  return left;
}

function parseSum(state: ParserState, depth: number): FormulaAst {
  let left = parseTerm(state, depth);
  while (state.p < state.toks.length) {
    const tok = state.toks[state.p];
    const op = tok?.t === "op" ? asAddOp(tok.v) : undefined;
    if (!op) break;
    state.p++;
    left = trackNode(state, { k: "bin", op, a: left, b: parseTerm(state, depth) });
  }
  return left;
}

function parseComparison(state: ParserState, depth: number): FormulaAst {
  checkDepth(depth);
  let left = parseSum(state, depth);
  while (state.p < state.toks.length) {
    const tok = state.toks[state.p];
    const op = tok?.t === "op" ? asCmpOp(tok.v) : undefined;
    if (!op) break;
    state.p++;
    left = trackNode(state, { k: "bin", op, a: left, b: parseSum(state, depth) });
  }
  return left;
}

const MAX_AST_CACHE = 512;
const astCache = new Map<string, FormulaAst>();

/** Parse a formula expression into an AST, enforcing syntax and size/depth limits. */
export function parseFormula(src: string): FormulaAst {
  const cached = astCache.get(src);
  if (cached) {
    astCache.delete(src);
    astCache.set(src, cached);
    return cached;
  }
  const toks = tokenize(src);
  if (toks.length === 0) {
    throw new FormulaError("FORMULA_SYNTAX", "Empty formula");
  }
  const state: ParserState = { toks, p: 0, nodes: 0 };
  const ast = parseComparison(state, 0);
  if (state.p !== toks.length) {
    throw new FormulaError("FORMULA_SYNTAX", "Unexpected trailing tokens");
  }
  if (astCache.size >= MAX_AST_CACHE) {
    const oldest = astCache.keys().next().value;
    if (oldest !== undefined) astCache.delete(oldest);
  }
  astCache.set(src, ast);
  return ast;
}
