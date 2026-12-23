import {
  type PropertyDefParsed,
  type PropertyId,
  type RowId,
  type SelectOption,
  type RowProps,
  type StatusGroup,
  type UserId,
  parseDateValue,
} from "@tn/core/contracts";
import {
  type FormulaBudget,
  FormulaError,
  type FormulaInput,
  evaluateFormula,
  parseFormula,
} from "../formula/index.ts";
import { findOption, isRollupValue, pickedOptions } from "../properties/index.ts";

export interface QueryRow {
  id: RowId;
  createdTime: string;
  createdBy?: UserId;
  /** Latest property or body edit; absent means never edited since creation. */
  lastEditedTime?: string;
  lastEditedBy?: UserId;
  props: Record<PropertyId, unknown>;
  /** Rollup values the server computed for this viewer. */
  computed?: Readonly<Record<PropertyId, unknown>> | undefined;
}

export type Schema = ReadonlyMap<PropertyId, PropertyDefParsed>;

export function schemaOf(defs: readonly PropertyDefParsed[]): Schema {
  return new Map(defs.map((d) => [d.id, d]));
}

export type QuickFilterState = Record<string, string[]>;

export interface Group {
  key: string;
  option?: SelectOption;
  /** Heading of a group that is not an option. */
  label?: string;
  /** What a row of this group holds in the grouped property; absent for "no value". */
  value?: RowProps[PropertyId];
  statusGroup?: StatusGroup;
  rows: QueryRow[];
}

function toFormulaInput(v: unknown): FormulaInput {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  const dateParsed = parseDateValue(v);
  if (dateParsed) return dateParsed;
  if (Array.isArray(v)) {
    const text = v
      .map((item) => (typeof item === "object" && item !== null && "text" in item && typeof item.text === "string" ? item.text : ""))
      .join("");
    return text;
  }
  return null;
}

interface ValueLookupEnv {
  row: QueryRow;
  schema: Schema;
  visited: Set<PropertyId>;
  memo: Map<PropertyId, unknown>;
  budget: FormulaBudget;
}

/** People and relation types a formula cannot read: a bare id would only be noise. */
const NO_FORMULA_TYPES: ReadonlySet<string> = new Set(["person", "relation", "created_by", "last_edited_by"]);

function toPropFormulaInput(id: PropertyId, env: ValueLookupEnv): FormulaInput {
  const raw = getValueWithVisited(id, env);
  const def = env.schema.get(id);
  if (def !== undefined && NO_FORMULA_TYPES.has(def.type)) return null;
  if (def?.type === "rollup") return rollupFormulaInput(raw);
  if (def?.type === "select" || def?.type === "multi_select" || def?.type === "status") return optionFormulaInput(def, raw);
  return toFormulaInput(raw);
}

/** A formula reads a rollup as its number (a percentage as the fraction), date or joined list. */
function rollupFormulaInput(raw: unknown): FormulaInput {
  if (!isRollupValue(raw) || raw.kind === "none") return null;
  return raw.kind === "list" ? raw.items.join(", ") : toFormulaInput(raw.value);
}

/** A formula reads options by name. */
function optionFormulaInput(def: PropertyDefParsed, raw: unknown): FormulaInput {
  if (def.type === "multi_select") return pickedOptions(def, raw).map((o) => o.name).join(", ");
  return typeof raw === "string" ? (findOption(def, raw)?.name ?? null) : null;
}

type MetadataType = "created_time" | "last_edited_time" | "created_by" | "last_edited_by";

const METADATA_VALUES: Readonly<Record<MetadataType, (row: QueryRow) => unknown>> = {
  created_time: (row) => ({ start: row.createdTime }),
  last_edited_time: (row) => ({ start: row.lastEditedTime ?? row.createdTime }),
  created_by: (row) => row.createdBy ?? null,
  last_edited_by: (row) => row.lastEditedBy ?? row.createdBy ?? null,
};

function storedOrMetadata(row: QueryRow, id: PropertyId, def: PropertyDefParsed | undefined): unknown {
  switch (def?.type) {
    case "created_time":
    case "last_edited_time":
    case "created_by":
    case "last_edited_by":
      return METADATA_VALUES[def.type](row);
    case "rollup":
      return row.computed?.[id] ?? null;
    default: {
      const v = row.props[id];
      return v === undefined ? null : v;
    }
  }
}

function getValueWithVisited(id: PropertyId, env: ValueLookupEnv): unknown {
  if (env.memo.has(id)) return env.memo.get(id);
  const def = env.schema.get(id);
  if (def?.type === "formula") {
    if (env.visited.has(id)) return null;
    env.visited.add(id);
    try {
      switch (def.config.formulaVersion) {
        case 1: {
          const ast = parseFormula(def.config.expression);
          const result = evaluateFormula(ast, (refId) => toPropFormulaInput(refId, env), env.budget);
          env.memo.set(id, result);
          return result;
        }
        default:
          return null;
      }
    } catch (err) {
      if (err instanceof FormulaError || err instanceof RangeError) {
        env.memo.set(id, null);
        return null;
      }
      throw err;
    } finally {
      env.visited.delete(id);
    }
  }
  return storedOrMetadata(env.row, id, def);
}

/** Read a row's property value, evaluating formulas (returning `null` on formula error or cycle). */
export function getValue(row: QueryRow, id: PropertyId, schema: Schema): unknown {
  return getValueWithVisited(id, {
    row,
    schema,
    visited: new Set(),
    memo: new Map(),
    budget: { steps: 0 },
  });
}
