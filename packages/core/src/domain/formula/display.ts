import { PropertyId } from "@tn/core/contracts";
import { parseFormula } from "./parse.ts";
import { FormulaError, type Tok, tokenize } from "./tokenize.ts";

function escapeQuoted(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function matchPropArg(toks: Tok[], i: number): (Tok & { t: "str" }) | undefined {
  const idTok = toks[i];
  const openTok = toks[i + 1];
  const argTok = toks[i + 2];
  const closeTok = toks[i + 3];
  if (idTok?.t !== "id" || idTok.v !== "prop") return undefined;
  if (openTok?.t !== "op" || openTok.v !== "(") return undefined;
  if (argTok?.t !== "str") return undefined;
  if (closeTok?.t !== "op" || closeTok.v !== ")") return undefined;
  return argTok;
}

function mapPropRefs(src: string, mapArg: (arg: string) => string): string {
  const toks = tokenize(src);
  let out = "";
  let cursor = 0;
  for (let i = 0; i < toks.length; i++) {
    const argTok = matchPropArg(toks, i);
    if (!argTok) continue;
    out += src.slice(cursor, argTok.start);
    out += `"${escapeQuoted(mapArg(argTok.v))}"`;
    cursor = argTok.end;
    i += 3;
  }
  return out + src.slice(cursor);
}

/** Convert stored `prop("<PropertyId>")` references into display `prop("<Name>")`. */
export function formulaToDisplay(src: string, nameOf: (id: PropertyId) => string | undefined): string {
  return mapPropRefs(src, (raw) => {
    const parsed = PropertyId.safeParse(raw);
    if (!parsed.success) return raw;
    return nameOf(parsed.data) ?? raw;
  });
}

/** Convert display `prop("<Name>")` references into stored `prop("<PropertyId>")`, validating stored limits. */
export function formulaFromDisplay(src: string, idOf: (name: string) => PropertyId | undefined): string {
  const stored = mapPropRefs(src, (name) => {
    const id = idOf(name);
    if (!id) {
      throw new FormulaError("FORMULA_SYNTAX", `Unknown property "${name}" in formula`);
    }
    return id;
  });
  parseFormula(stored);
  return stored;
}
