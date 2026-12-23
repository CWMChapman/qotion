export const FORMULA_LIMITS = {
  maxLength: 1000,
  maxDepth: 32,
  maxNodes: 500,
  maxSteps: 10000,
} as const;

export interface FormulaLimits {
  maxLength: 1000;
  maxDepth: 32;
  maxNodes: 500;
  maxSteps: 10000;
}

export type FormulaErrorCode =
  | "FORMULA_TOO_LONG"
  | "FORMULA_TOO_DEEP"
  | "FORMULA_TOO_LARGE"
  | "FORMULA_SYNTAX"
  | "FORMULA_BUDGET";

export class FormulaError extends Error {
  readonly code: FormulaErrorCode;

  constructor(code: FormulaErrorCode, message: string) {
    super(message);
    this.name = "FormulaError";
    this.code = code;
  }
}

export type Tok =
  | { t: "num"; v: number; start: number; end: number }
  | { t: "str"; v: string; start: number; end: number }
  | { t: "id"; v: string; start: number; end: number }
  | { t: "op"; v: string; start: number; end: number };

const TWO_CHAR_OPS = new Set([">=", "<=", "==", "!="]);
const ONE_CHAR_OPS = new Set(["+", "-", "*", "/", ">", "<", "(", ")", ","]);

function readNumber(src: string, start: number): { tok: Tok; next: number } {
  let j = start;
  let dots = 0;
  while (j < src.length) {
    const ch = src[j];
    if (ch === undefined || !/[0-9.]/.test(ch)) break;
    if (ch === ".") dots++;
    j++;
  }
  const raw = src.slice(start, j);
  const num = Number(raw);
  if (dots > 1 || raw === "." || Number.isNaN(num)) {
    throw new FormulaError("FORMULA_SYNTAX", `Invalid number literal "${raw}"`);
  }
  return { tok: { t: "num", v: num, start, end: j }, next: j };
}

function readString(src: string, start: number): { tok: Tok; next: number } {
  let j = start + 1;
  let value = "";
  while (j < src.length) {
    const ch = src[j];
    if (ch === undefined) break;
    if (ch === "\\") {
      const next = src[j + 1];
      if (next === undefined) {
        throw new FormulaError("FORMULA_SYNTAX", "Unterminated escape in string literal");
      }
      value += next;
      j += 2;
      continue;
    }
    if (ch === '"') {
      return { tok: { t: "str", v: value, start, end: j + 1 }, next: j + 1 };
    }
    value += ch;
    j++;
  }
  throw new FormulaError("FORMULA_SYNTAX", "Unterminated string literal");
}

function readIdent(src: string, start: number): { tok: Tok; next: number } {
  let j = start;
  while (j < src.length) {
    const ch = src[j];
    if (ch === undefined || !/[A-Za-z_0-9]/.test(ch)) break;
    j++;
  }
  return { tok: { t: "id", v: src.slice(start, j), start, end: j }, next: j };
}

/** Tokenize a formula expression, enforcing `maxLength`. */
export function tokenize(src: string): Tok[] {
  if (src.length > FORMULA_LIMITS.maxLength) {
    throw new FormulaError("FORMULA_TOO_LONG", `Formula length ${src.length} exceeds ${FORMULA_LIMITS.maxLength}`);
  }
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === undefined) break;
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9.]/.test(c)) {
      const res = readNumber(src, i);
      out.push(res.tok);
      i = res.next;
    } else if (c === '"') {
      const res = readString(src, i);
      out.push(res.tok);
      i = res.next;
    } else if (/[A-Za-z_]/.test(c)) {
      const res = readIdent(src, i);
      out.push(res.tok);
      i = res.next;
    } else {
      const two = src.slice(i, i + 2);
      if (TWO_CHAR_OPS.has(two)) {
        out.push({ t: "op", v: two, start: i, end: i + 2 });
        i += 2;
      } else if (ONE_CHAR_OPS.has(c)) {
        out.push({ t: "op", v: c, start: i, end: i + 1 });
        i++;
      } else {
        throw new FormulaError("FORMULA_SYNTAX", `Unexpected character "${c}"`);
      }
    }
  }
  return out;
}
