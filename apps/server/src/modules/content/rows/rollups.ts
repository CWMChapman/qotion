import { type CollectionId, type PropertyDefParsed, type PropertyId, type RollupValue, type Row, type RowId, type UserId } from "@tn/core/contracts";
import { computeRollup, getValue, relatedOf, rollupFunctionsFor, schemaOf, type QueryRow, type Schema } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { ScopedRead } from "../../../db/scoped.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { listMemberIds, type WorkspaceAccess } from "../../workspaces/index.ts";
import { loadCollectionSchema, toQueryRow, toRow, type CollectionSchema } from "../schema/read.ts";
import { loadLiveRows } from "./repo.ts";
import { grantFor, targetTeam } from "./row-relations.ts";

// Rollup values, computed on every read for the caller: pages of a database they cannot read count as absent.

type RollupDef = Extract<PropertyDefParsed, { type: "rollup" }>;
type Deps = { access: WorkspaceAccess };
/** One linked database as the caller may read it. */
type Target = { schema: Schema; rows: ReadonlyMap<RowId, QueryRow> };
type Source = { collectionId: CollectionId; relationId: PropertyId };

const CHUNK = 1_000;
const NONE: RollupValue = { kind: "none" };
const PEOPLE_TYPES: ReadonlySet<string> = new Set(["person", "created_by", "last_edited_by", "formula"]);

async function readTarget(deps: Deps, ctx: ServiceCtx, o: { read: ScopedRead; collectionId: CollectionId; ids: readonly RowId[] }): Promise<Target | null> {
  const teamId = await targetTeam(o.read, o.collectionId);
  if (teamId === null || !(await grantFor(deps.access, ctx, teamId)).read) return null;
  const schema = await loadCollectionSchema(o.read, o.collectionId);
  if (schema === null) return null;
  const rows = new Map<RowId, QueryRow>();
  for (let i = 0; i < o.ids.length; i += CHUNK) {
    const found = await loadLiveRows(o.read, o.collectionId, o.ids.slice(i, i + CHUNK));
    for (const raw of found) {
      const row = toRow(raw, schema);
      rows.set(row.id, toQueryRow(row));
    }
  }
  return { schema: schemaOf(schema.properties), rows };
}

/** The databases the rollups read, each loaded once with every page any of them needs. */
async function readTargets(deps: Deps, ctx: ServiceCtx, o: { read: ScopedRead; sources: readonly Source[]; rows: readonly Row[] }) {
  const wanted = new Map<CollectionId, Set<RowId>>();
  for (const { collectionId, relationId } of o.sources) {
    const ids = wanted.get(collectionId) ?? new Set<RowId>();
    for (const row of o.rows) for (const id of relatedOf(row.props[relationId])) ids.add(id);
    wanted.set(collectionId, ids);
  }
  const out = new Map<CollectionId, Target | null>();
  for (const [collectionId, ids] of wanted) out.set(collectionId, await readTarget(deps, ctx, { read: o.read, collectionId, ids: [...ids] }));
  return out;
}

/** The member names, only when a target value shows people. */
async function namesFor(read: ScopedRead, defs: readonly PropertyDefParsed[]): Promise<ReadonlyMap<UserId, string>> {
  if (!defs.some((def) => PEOPLE_TYPES.has(def.type))) return new Map();
  const users = await getUsersByIds(read, await listMemberIds(read, read.workspaceId));
  return new Map(users.map((u) => [u.id, u.name]));
}

type Plan = { def: RollupDef; relationId: PropertyId; target: Target; targetDef: PropertyDefParsed };

function valueFor(plan: Plan, row: Row, people: ReadonlyMap<UserId, string>): RollupValue {
  const values = relatedOf(row.props[plan.relationId]).flatMap((id) => {
    const linked = plan.target.rows.get(id);
    return linked === undefined ? [] : [getValue(linked, plan.targetDef.id, plan.target.schema)];
  });
  return withNumberFormat(computeRollup(plan.def.config.function, plan.targetDef, { values, ctx: { people } }), plan.def.config.numberFormat);
}

/** The rollup's own number format; a percentage stays one, and "percent" reads 20 as 20% like a number property. */
export function withNumberFormat(value: RollupValue, format: RollupDef["config"]["numberFormat"]): RollupValue {
  if (format === undefined || value.kind !== "number" || value.format === "percent") return value;
  return { kind: "number", format, value: format === "percent" && value.value !== null ? value.value / 100 : value.value };
}

/** Null when the relation, the property or the function no longer fits, or the caller cannot read the database. */
function planFor(def: RollupDef, relation: Source | undefined, targets: ReadonlyMap<CollectionId, Target | null>): Plan | null {
  const target = relation === undefined ? null : (targets.get(relation.collectionId) ?? null);
  const targetDef = target?.schema.get(def.config.targetPropertyId);
  if (relation === undefined || target === null || targetDef === undefined) return null;
  return rollupFunctionsFor(targetDef.type).includes(def.config.function) ? { def, relationId: relation.relationId, target, targetDef } : null;
}

/** The rows with `rollups` filled in for the caller. */
export async function attachRollups(
  deps: Deps,
  ctx: ServiceCtx,
  o: { read: ScopedRead; schema: Pick<CollectionSchema, "properties">; rows: readonly Row[] },
): Promise<Row[]> {
  const rollups = o.schema.properties.filter((p): p is RollupDef => p.type === "rollup");
  if (rollups.length === 0 || o.rows.length === 0) return [...o.rows];
  const sources = new Map<PropertyId, Source>();
  for (const def of o.schema.properties) {
    if (def.type === "relation" && rollups.some((r) => r.config.relationPropertyId === def.id)) {
      sources.set(def.id, { collectionId: def.config.targetCollectionId, relationId: def.id });
    }
  }
  const targets = await readTargets(deps, ctx, { read: o.read, sources: [...sources.values()], rows: o.rows });
  const plans = rollups.map((def) => ({ id: def.id, plan: planFor(def, sources.get(def.config.relationPropertyId), targets) }));
  const people = await namesFor(o.read, plans.flatMap((p) => p.plan?.targetDef ?? []));
  return o.rows.map((row) => ({
    ...row,
    rollups: Object.fromEntries(plans.map(({ id, plan }) => [id, plan === null ? NONE : valueFor(plan, row, people)])),
  }));
}
