import {
  type NotionProperty,
  type OptionColor,
  OptionId,
  PropertyDef,
  PropertyId,
  type SelectOption,
  type StatusGroup,
  type StatusGroupId,
} from "@tn/core/contracts";
import { mapFormula } from "./formula.ts";

// External ids are source-agnostic strings, stored in external_refs.
export const propertyRefId = (dbId: string, name: string): string => `${dbId}:prop:${name}`;
export const optionRefId = (dbId: string, propName: string, optionName: string): string =>
  `${dbId}:prop:${propName}:opt:${optionName}`;

export type ExistingPropertyRefs = {
  /** Keyed by propertyRefId. */
  properties: ReadonlyMap<string, { id: PropertyId; def: PropertyDef }>;
  /** Keyed by optionRefId. */
  options: ReadonlyMap<string, OptionId>;
};

/** `idOf` gives the planned id of a property of the database being imported. */
export type LinkConfig = (prop: NotionProperty, idOf: (name: string) => PropertyId | undefined) => Record<string, unknown> | undefined;

export type PlanPropertiesInput = {
  dbId: string;
  props: readonly NotionProperty[];
  existingRefs: ExistingPropertyRefs;
  newId: () => string;
  /** The config of a relation or rollup whose databases are here; undefined: it stays unsupported. */
  relationConfig?: LinkConfig | undefined;
};

export type PlannedProperty = {
  propertyRefId: string;
  def: PropertyDef;
  /** Every Notion option of this property (stored and new), by its Notion name. */
  optionIdsByName: ReadonlyMap<string, OptionId>;
};

export type UnsupportedProperty = {
  kind: "property" | "formula";
  name: string;
  notionType: string;
  detail: string;
};

/** `updates` holds the merged definition: stored options keep their ids, new options are appended. */
export type PropertyPlan = {
  creates: PlannedProperty[];
  updates: PlannedProperty[];
  unchanged: PlannedProperty[];
  unsupported: UnsupportedProperty[];
};

type Entry = {
  prop: NotionProperty;
  ref: string;
  id: PropertyId;
  existing: { id: PropertyId; def: PropertyDef } | undefined;
};

type Built =
  | { ok: true; def: PropertyDef; optionIdsByName: Map<string, OptionId>; changed: boolean }
  | { ok: false; kind: "property" | "formula"; detail: string };

type Parsed = { ok: true; def: PropertyDef } | { ok: false; detail: string };

const FALLBACK_GROUP_NAME: Readonly<Record<StatusGroupId, string>> = {
  to_do: "To do",
  in_progress: "In progress",
  complete: "Complete",
};

export function planProperties(input: PlanPropertiesInput): PropertyPlan {
  const entries: Entry[] = input.props.map((prop) => {
    const ref = propertyRefId(input.dbId, prop.name);
    const existing = input.existingRefs.properties.get(ref);
    return { prop, ref, existing, id: existing?.id ?? PropertyId.parse(input.newId()) };
  });
  const idByName = new Map(entries.map((entry) => [entry.prop.name, entry.id]));
  const idOf = (name: string): PropertyId | undefined => idByName.get(name);
  const plan: PropertyPlan = { creates: [], updates: [], unchanged: [], unsupported: [] };
  for (const entry of entries) {
    const built = build(entry, input, idOf);
    if (!built.ok) {
      plan.unsupported.push({ kind: built.kind, name: entry.prop.name, notionType: entry.prop.notionType, detail: built.detail });
      continue;
    }
    const planned: PlannedProperty = { propertyRefId: entry.ref, def: built.def, optionIdsByName: built.optionIdsByName };
    if (entry.existing === undefined) plan.creates.push(planned);
    else if (built.changed) plan.updates.push(planned);
    else plan.unchanged.push(planned);
  }
  // A rollup is created after the relation and the property it reads.
  plan.creates.sort((a, b) => Number(a.def.type === "rollup") - Number(b.def.type === "rollup"));
  return plan;
}

function build(entry: Entry, input: PlanPropertiesInput, idOf: (name: string) => PropertyId | undefined): Built {
  const { prop, existing } = entry;
  if (prop.type === "unsupported") return fail("property", `Notion type "${prop.notionType}" is not supported`);
  if (existing !== undefined && existing.def.type !== prop.type) {
    return fail("property", "Notion type changed; the stored property is kept");
  }
  switch (prop.type) {
    case "select":
    case "multi_select":
    case "status":
      return buildOptionProperty(entry, input, prop.type);
    case "formula":
      return buildFormula(entry, idOf);
    case "relation":
    case "rollup":
      return buildLinked(entry, input, idOf);
    default:
      return buildPlain(entry);
  }
}

function fail(kind: "property" | "formula", detail: string): Built {
  return { ok: false, kind, detail };
}

/** Types without options or formula: stored config is kept, so a re-run never rewrites them. */
function buildPlain(entry: Entry): Built {
  if (entry.existing !== undefined) {
    return { ok: true, def: entry.existing.def, optionIdsByName: new Map(), changed: false };
  }
  const config = entry.prop.type === "number" ? { format: "number" } : {};
  return fromParsed(parseDef(entry, config), new Map(), false);
}

const ROLLUP_NOT_MAPPED = "The rolled-up property or calculation is not supported, or its linked database is not imported";

function buildLinked(entry: Entry, input: PlanPropertiesInput, idOf: (name: string) => PropertyId | undefined): Built {
  if (entry.existing !== undefined) return buildPlain(entry);
  const config = input.relationConfig?.(entry.prop, idOf);
  if (config === undefined) return fail("property", entry.prop.type === "rollup" ? ROLLUP_NOT_MAPPED : "The linked database is not part of this import; import it, then import this one again");
  return fromParsed(parseDef(entry, config), new Map(), false);
}

function buildFormula(entry: Entry, idOf: (name: string) => PropertyId | undefined): Built {
  const mapped = mapFormula(entry.prop.formula ?? "", idOf);
  if (!mapped.ok) return fail("formula", mapped.detail);
  const stored = entry.existing?.def.type === "formula" ? entry.existing.def.config.expression : undefined;
  const config = { formulaVersion: 1, expression: mapped.expression };
  return fromParsed(parseDef(entry, config), new Map(), stored !== mapped.expression);
}

/** Collects unique Notion options from `prop.options` and `prop.groups[*].options` (preserving order). */
export function notionOptionsOf(prop: NotionProperty): ReadonlyArray<{ name: string; color: OptionColor }> {
  const seen = new Set<string>();
  const out: Array<{ name: string; color: OptionColor }> = [];
  for (const opt of [...(prop.options ?? []), ...(prop.groups ?? []).flatMap((g) => g.options)]) {
    if (seen.has(opt.name)) continue;
    seen.add(opt.name);
    out.push(opt);
  }
  return out;
}

function buildStatusProperty(o: {
  entry: Entry;
  options: SelectOption[];
  added: readonly SelectOption[];
  ids: Map<string, OptionId>;
}): Built {
  const { prop, existing } = o.entry;
  const groups = statusGroups(prop, storedGroups(existing?.def), o.added);
  const storedDefault = existing?.def.type === "status" ? existing.def.config.defaultOptionId : undefined;
  const defaultOptionId = storedDefault ?? (prop.defaultOption === undefined ? undefined : o.ids.get(prop.defaultOption));
  const changed = o.added.length > 0 || (storedDefault === undefined && defaultOptionId !== undefined);
  return fromParsed(parseDef(o.entry, { options: o.options, groups, defaultOptionId }), o.ids, changed);
}

function buildOptionProperty(entry: Entry, input: PlanPropertiesInput, type: "select" | "multi_select" | "status"): Built {
  const { prop, existing } = entry;
  const ids = new Map<string, OptionId>();
  const added: SelectOption[] = [];
  for (const opt of notionOptionsOf(prop)) {
    const known = input.existingRefs.options.get(optionRefId(input.dbId, prop.name, opt.name));
    const id = known ?? OptionId.parse(input.newId());
    ids.set(opt.name, id);
    if (known === undefined) added.push({ id, name: opt.name, color: opt.color });
  }
  const options = [...storedOptions(existing?.def), ...added];
  if (type !== "status") return fromParsed(parseDef(entry, { options }), ids, added.length > 0);
  return buildStatusProperty({ entry, options, added, ids });
}

function storedOptions(def: PropertyDef | undefined): SelectOption[] {
  return def?.type === "select" || def?.type === "multi_select" || def?.type === "status" ? def.config.options : [];
}

function storedGroups(def: PropertyDef | undefined): StatusGroup[] | undefined {
  return def?.type === "status" ? def.config.groups : undefined;
}

/** Stored groups keep their options; new options join the group Notion puts them in. */
function statusGroups(
  prop: NotionProperty,
  stored: StatusGroup[] | undefined,
  added: readonly SelectOption[],
): StatusGroup[] {
  const base: StatusGroup[] =
    stored ?? (prop.groups ?? []).map((g) => ({ id: g.id, name: g.name.trim() || FALLBACK_GROUP_NAME[g.id], optionIds: [] }));
  const groupOfName = new Map<string, StatusGroupId>();
  for (const g of prop.groups ?? []) for (const o of g.options) groupOfName.set(o.name, g.id);
  return base.map((g) => ({
    ...g,
    optionIds: [...g.optionIds, ...added.filter((o) => groupOfName.get(o.name) === g.id).map((o) => o.id)],
  }));
}

/** Validates the candidate against the stored-definition schema; an invalid one makes the property unsupported. */
function parseDef(entry: Entry, config: unknown): Parsed {
  const parsed = PropertyDef.safeParse({ v: 1, id: entry.id, name: entry.prop.name, type: entry.prop.type, config });
  if (!parsed.success) return { ok: false, detail: parsed.error.issues[0]?.message ?? "invalid property" };
  return { ok: true, def: parsed.data };
}

function fromParsed(parsed: Parsed, ids: Map<string, OptionId>, changed: boolean): Built {
  if (!parsed.ok) return fail("property", parsed.detail);
  return { ok: true, def: parsed.def, optionIdsByName: ids, changed };
}
