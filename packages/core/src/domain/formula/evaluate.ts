import type { PropertyId, PropertyValue, RichTextSpan } from "@tn/core/contracts";
import type { FormulaAst, FormulaBinOp, FormulaFn } from "./parse.ts";
import { FORMULA_LIMITS, FormulaError } from "./tokenize.ts";

export type FormulaInput = PropertyValue | string | undefined;
export type FormulaVal = number | string | boolean | null;

type RelOp = ">" | "<" | ">=" | "<=";
type ArithOp = "+" | "-" | "*" | "/";

const ARITH: Readonly<Record<ArithOp, (x: number, y: number) => number | null>> = {
  "+": (x, y) => x + y,
  "-": (x, y) => x - y,
  "*": (x, y) => x * y,
  "/": (x, y) => (y === 0 ? null : x / y),
};

const REL_NUM: Readonly<Record<RelOp, (x: number, y: number) => boolean>> = {
  ">": (x, y) => x > y,
  "<": (x, y) => x < y,
  ">=": (x, y) => x >= y,
  "<=": (x, y) => x <= y,
};

const REL_STR: Readonly<Record<RelOp, (x: string, y: string) => boolean>> = {
  ">": (x, y) => x > y,
  "<": (x, y) => x < y,
  ">=": (x, y) => x >= y,
  "<=": (x, y) => x <= y,
};

/** A `files` value reads as its file names. */
function isNamedList(v: unknown): v is ReadonlyArray<{ kind: string; name: string }> {
  const items: unknown[] = Array.isArray(v) ? v : [];
  return items.some((item) => typeof item === "object" && item !== null && "kind" in item && "name" in item);
}

function isRichTextSpanArray(v: unknown): v is readonly RichTextSpan[] {
  return Array.isArray(v);
}

function normalizeInput(v: FormulaInput): FormulaVal {
  if (v === null || v === undefined) return null;
  if (isNamedList(v)) return v.map((item) => item.name).join(", ");
  if (isRichTextSpanArray(v)) return v.map((s) => s.text).join("");
  if (typeof v === "object") return "start" in v ? v.start : "";
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  return null;
}

function toNum(v: FormulaVal): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  return 0;
}

function compareRel(a: FormulaVal, b: FormulaVal, op: RelOp): boolean {
  const x = a ?? 0;
  const y = b ?? 0;
  if (typeof x === "number" && typeof y === "number") return REL_NUM[op](x, y);
  if (typeof x === "string" && typeof y === "string") return REL_STR[op](x, y);
  return REL_NUM[op](toNum(x), toNum(y));
}

function isArithOp(op: FormulaBinOp): op is ArithOp {
  return op === "+" || op === "-" || op === "*" || op === "/";
}

function evalArith(op: ArithOp, a: FormulaVal, b: FormulaVal): FormulaVal {
  if (op === "+" && (typeof a === "string" || typeof b === "string")) {
    return `${a ?? ""}${b ?? ""}`;
  }
  const x = typeof a === "number" ? a : 0;
  const y = typeof b === "number" ? b : 0;
  return ARITH[op](x, y);
}

function evalBin(op: FormulaBinOp, a: FormulaVal, b: FormulaVal): FormulaVal {
  if (isArithOp(op)) return evalArith(op, a, b);
  if (op === "==") return (a ?? 0) === (b ?? 0);
  if (op === "!=") return (a ?? 0) !== (b ?? 0);
  return compareRel(a, b, op);
}

export interface FormulaBudget {
  steps: number;
}

interface EvalCtx {
  get: (id: PropertyId) => FormulaInput;
  budget: FormulaBudget;
}

function evalIf(args: FormulaAst[], ctx: EvalCtx): FormulaVal {
  const [cond, thenBranch, elseBranch] = args;
  if (!cond || !thenBranch) return null;
  if (evalNode(cond, ctx)) return evalNode(thenBranch, ctx);
  return elseBranch ? evalNode(elseBranch, ctx) : null;
}

function evalNumFn(args: FormulaAst[], ctx: EvalCtx, fn: (n: number) => number): FormulaVal {
  const arg = args[0];
  const v = arg ? evalNode(arg, ctx) : null;
  return typeof v === "number" ? fn(v) : null;
}

function evalMinMax(args: FormulaAst[], ctx: EvalCtx, fn: (...vs: number[]) => number): FormulaVal {
  const vs = args.map((a) => evalNode(a, ctx)).filter((v): v is number => typeof v === "number");
  return vs.length === 0 ? null : fn(...vs);
}

function evalCall(fn: FormulaFn, args: FormulaAst[], ctx: EvalCtx): FormulaVal {
  switch (fn) {
    case "if":
      return evalIf(args, ctx);
    case "round":
      return evalNumFn(args, ctx, Math.round);
    case "abs":
      return evalNumFn(args, ctx, Math.abs);
    case "min":
      return evalMinMax(args, ctx, Math.min);
    case "max":
      return evalMinMax(args, ctx, Math.max);
    case "empty": {
      const v = args[0] ? evalNode(args[0], ctx) : null;
      return v === null || v === "" || v === 0;
    }
  }
}

function evalNode(node: FormulaAst, ctx: EvalCtx): FormulaVal {
  ctx.budget.steps++;
  if (ctx.budget.steps > FORMULA_LIMITS.maxSteps) {
    throw new FormulaError("FORMULA_BUDGET", `Formula evaluation exceeded ${FORMULA_LIMITS.maxSteps} steps`);
  }
  switch (node.k) {
    case "lit":
      return node.v;
    case "prop":
      return normalizeInput(ctx.get(node.id));
    case "neg": {
      const a = evalNode(node.a, ctx);
      return typeof a === "number" ? -a : null;
    }
    case "bin":
      return evalBin(node.op, evalNode(node.a, ctx), evalNode(node.b, ctx));
    case "call":
      return evalCall(node.fn, node.args, ctx);
  }
}

/** Evaluate a parsed formula AST against `get`, enforcing the step budget (optionally shared). */
export function evaluateFormula(
  ast: FormulaAst,
  get: (id: PropertyId) => FormulaInput,
  budget: FormulaBudget = { steps: 0 },
): FormulaVal {
  return evalNode(ast, { get, budget });
}
