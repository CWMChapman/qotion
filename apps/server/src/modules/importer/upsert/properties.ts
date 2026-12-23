import {
  PropertyDef,
  PropertyId,
  type CollectionBundle,
  type NotionProperty,
  type OptionId,
} from "@tn/core/contracts";
import type { LinkConfig } from "../map/properties.ts";
import {
  notionOptionsOf,
  planProperties,
  propertyRefId,
  optionRefId,
  type ExistingPropertyRefs,
  type PropertyPlan,
} from "../map/properties.ts";
import { AppError } from "../../../errors.ts";
import { propertyState } from "./target-state.ts";
import { generationFor } from "./refs.ts";
import type {
  Counts,
  PropertyPlanResult,
  PropertyTargets,
  RefBook,
  UnsupportedItem,
} from "./types.ts";

const emptyCounts = (): Counts => ({ created: 0, updated: 0, unchanged: 0, skipped: 0 });
const optionCountOf = (def: PropertyDef): number =>
  def.type === "select" || def.type === "multi_select" || def.type === "status" ? def.config.options.length : 0;

const titleDef = (id: PropertyId): PropertyDef =>
  PropertyDef.parse({ v: 1, id, name: "Name", type: "title", config: {} });

type LiveProp = { id: PropertyId; def: PropertyDef; version: number };
type LiveProps = { liveIds: Set<string>; live: Map<string, LiveProp> };

function livePropsOf(bundle: CollectionBundle | null): LiveProps {
  const live = new Map<string, LiveProp>();
  for (const prop of bundle?.properties ?? []) live.set(prop.def.id, { id: prop.def.id, def: prop.def, version: prop.version });
  return { liveIds: new Set(live.keys()), live };
}

function titleNotion(exportProps: readonly NotionProperty[]): NotionProperty | undefined {
  return exportProps.find((p) => p.type === "title");
}

function addLiveRefs(o: {
  exportProps: readonly NotionProperty[];
  dbId: string;
  collectionState: "live" | "missing";
  live: LiveProps;
  refBook: RefBook;
  properties: Map<string, { id: PropertyId; def: PropertyDef }>;
}): void {
  for (const prop of o.exportProps) {
    const ref = o.refBook.properties.get(propertyRefId(o.dbId, prop.name)) ?? null;
    if (ref === null || propertyState(ref, o.live.liveIds, o.collectionState) !== "live") continue;
    const target = o.live.live.get(ref.targetId);
    if (target === undefined) continue;
    o.properties.set(propertyRefId(o.dbId, prop.name), { id: target.id, def: target.def });
  }
}

function addTitleRef(o: {
  title: NotionProperty;
  dbId: string;
  live: LiveProps;
  newId: () => string;
  properties: Map<string, { id: PropertyId; def: PropertyDef }>;
}): void {
  const liveTitle = [...o.live.live.values()].find((p) => p.def.type === "title");
  if (liveTitle !== undefined) {
    o.properties.set(propertyRefId(o.dbId, o.title.name), { id: liveTitle.id, def: liveTitle.def });
    return;
  }
  const id = PropertyId.parse(o.newId());
  o.properties.set(propertyRefId(o.dbId, o.title.name), { id, def: titleDef(id) });
}

function addOptionRefs(o: {
  exportProps: readonly NotionProperty[];
  dbId: string;
  properties: Map<string, { id: PropertyId; def: PropertyDef }>;
  options: Map<string, OptionId>;
}): void {
  for (const [refId, target] of o.properties) {
    const prop = o.exportProps.find((p) => propertyRefId(o.dbId, p.name) === refId);
    if (prop === undefined) continue;
    if (target.def.type !== "select" && target.def.type !== "multi_select" && target.def.type !== "status") continue;
    for (const option of target.def.config.options) o.options.set(optionRefId(o.dbId, prop.name, option.name), option.id);
  }
}

/** Existing refs the mapper may reuse; stale ones are excluded so their targets are recreated. */
function existingRefsFor(o: {
  exportProps: readonly NotionProperty[];
  dbId: string;
  collectionState: "live" | "missing";
  live: LiveProps;
  refBook: RefBook;
  newId: () => string;
}): ExistingPropertyRefs {
  const properties = new Map<string, { id: PropertyId; def: PropertyDef }>();
  const options = new Map<string, OptionId>();
  addLiveRefs({ ...o, properties });
  const title = titleNotion(o.exportProps);
  if (title !== undefined) addTitleRef({ title, dbId: o.dbId, live: o.live, newId: o.newId, properties });
  addOptionRefs({ exportProps: o.exportProps, dbId: o.dbId, properties, options });
  return { properties, options };
}

function countCreates(plan: PropertyPlan, o: {
  byRef: Map<string, NotionProperty>;
  refBook: RefBook;
  counts: Counts;
  options: Counts;
  byName: PropertyTargets;
  planned: PropertyPlanResult["planned"];
}): void {
  for (const entry of plan.creates) {
    const prop = o.byRef.get(entry.propertyRefId);
    if (prop === undefined) continue;
    o.counts.created += 1;
    o.options.created += optionCountOf(entry.def);
    const generation = generationFor(o.refBook.properties.get(entry.propertyRefId) ?? null);
    o.planned.creates.push({ name: prop.name, def: entry.def, generation });
    o.byName.set(prop.name, { id: entry.def.id, def: entry.def, version: null, optionIdsByName: entry.optionIdsByName });
  }
}

function countExisting(plan: PropertyPlan, o: {
  byRef: Map<string, NotionProperty>;
  live: LiveProps;
  counts: Counts;
  options: Counts;
  byName: PropertyTargets;
  planned: PropertyPlanResult["planned"];
}): void {
  for (const entry of [...plan.updates, ...plan.unchanged]) {
    const prop = o.byRef.get(entry.propertyRefId);
    if (prop === undefined) continue;
    if (prop.type === "title") {
      const version = o.live.live.get(entry.def.id)?.version ?? null;
      const rename = entry.def.name !== prop.name;
      o.counts[rename ? "updated" : "unchanged"] += 1;
      o.byName.set(prop.name, { id: entry.def.id, def: entry.def, version, optionIdsByName: new Map() });
      o.planned.title = { name: prop.name, id: entry.def.id, version, rename };
      continue;
    }
    const target = o.live.live.get(entry.def.id);
    if (target === undefined) continue;
    const stored = optionCountOf(target.def);
    if (plan.updates.includes(entry)) {
      o.counts.updated += 1;
      o.options.created += Math.max(0, optionCountOf(entry.def) - stored);
      o.options.unchanged += stored;
      o.planned.updates.push({ name: prop.name, def: entry.def, generation: 0 });
    } else {
      o.counts.unchanged += 1;
      o.options.unchanged += stored;
      o.planned.unchanged.push({ name: prop.name });
    }
    o.byName.set(prop.name, { id: entry.def.id, def: entry.def, version: target.version, optionIdsByName: entry.optionIdsByName });
  }
}

const nameKey = (name: string): string => name.trim().toLowerCase();

/**
 * The property service refuses a name another property has (case does not count). Checked in the plan so an
 * export with such a pair fails before any write instead of partway. Only creates are checked, and only against
 * the export's own names: a live property may be this one, left without its ref by an interrupted run.
 */
function assertNamesUnique(planned: PropertyPlanResult["planned"], live: LiveProps): void {
  const liveTitle = [...live.live.values()].find((p) => p.def.type === "title");
  const title = planned.title?.name ?? liveTitle?.def.name ?? "Name";
  const taken = new Set([title, ...[...planned.updates, ...planned.unchanged].map((p) => p.name)].map(nameKey));
  for (const { name } of planned.creates) {
    if (taken.has(nameKey(name))) {
      throw new AppError("VALIDATION_FAILED", `A property with this name already exists: ${name}`, { reason: "DUPLICATE_NAME" });
    }
    taken.add(nameKey(name));
  }
}

/** Plans properties/options against the refs and the live collection; never writes. */
export function planPropertiesFor(o: {
  exportProps: readonly NotionProperty[];
  dbId: string;
  bundle: CollectionBundle | null;
  collectionAction: "create" | "update" | "skip";
  refBook: RefBook;
  newId: () => string;
  relationConfig?: LinkConfig | undefined;
}): PropertyPlanResult {
  const live = livePropsOf(o.bundle);
  const collectionState = o.collectionAction === "create" ? "missing" : "live";
  const existing = existingRefsFor({ ...o, collectionState, live });
  const trashed = o.exportProps.filter((prop) => {
    const ref = o.refBook.properties.get(propertyRefId(o.dbId, prop.name)) ?? null;
    return prop.type !== "title" && propertyState(ref, live.liveIds, collectionState) === "trashed";
  });
  const trashedNames = new Set(trashed.map((p) => p.name));
  const propsForPlan = o.exportProps.filter((p) => !trashedNames.has(p.name));
  const plan = planProperties({ dbId: o.dbId, props: propsForPlan, existingRefs: existing, newId: o.newId, relationConfig: o.relationConfig });
  const counts = emptyCounts();
  const options = emptyCounts();
  const planned: PropertyPlanResult["planned"] = { creates: [], updates: [], unchanged: [], title: null, trashed: [] };
  const byName: PropertyTargets = new Map();
  const byRef = new Map(propsForPlan.map((p) => [propertyRefId(o.dbId, p.name), p]));
  countCreates(plan, { byRef, refBook: o.refBook, counts, options, byName, planned });
  countExisting(plan, { byRef, live, counts, options, byName, planned });
  const warnings: string[] = [];
  for (const prop of trashed) {
    counts.skipped += 1;
    options.skipped += notionOptionsOf(prop).length;
    warnings.push(`property ${prop.name} is in trash in Qotion; skipped`);
    planned.trashed.push({ name: prop.name });
  }
  assertNamesUnique(planned, live);
  for (const u of plan.unsupported) if (u.notionType === "relation" || u.notionType === "rollup") warnings.push(`property ${u.name} was not imported: ${u.detail}`);
  const unsupported: UnsupportedItem[] = plan.unsupported.map((u) => ({ ...u }));
  return { counts, options, unsupported, warnings, byName, planned };
}
