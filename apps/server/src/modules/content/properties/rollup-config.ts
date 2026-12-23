import { PropertyId, type PropertyDef, type PropertyDefParsed, type CollectionId } from "@tn/core/contracts";
import { rollupFunctionsFor } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { grantFor, targetTeam } from "../rows/row-relations.ts";
import type { PropertyServiceDeps } from "./op-support.ts";
import { getProperty } from "./repo.ts";

// Writing a rollup property: its relation must be here, and its property in a database the actor can read.

/** The relation's database, if the actor may read it. Read before the write transaction. */
export async function rollupTarget(deps: PropertyServiceDeps, ctx: ServiceCtx, config: unknown): Promise<CollectionId | null> {
  const raw: unknown = typeof config === "object" && config !== null && "relationPropertyId" in config ? config.relationPropertyId : null;
  const id = PropertyId.safeParse(raw);
  if (!id.success) return null;
  const read = scopedRead(deps.db.orm, ctx.workspaceId);
  const relation = (await getProperty(read, id.data))?.def;
  if (relation?.type !== "relation") return null;
  const teamId = await targetTeam(read, relation.config.targetCollectionId);
  return teamId !== null && (await grantFor(deps.access, ctx, teamId)).read ? relation.config.targetCollectionId : null;
}

const invalid = (reason: string, message: string): AppError => new AppError("VALIDATION_FAILED", message, { reason });

type RollupDef = Extract<PropertyDef, { type: "rollup" }>;

const reads = ({ config }: RollupDef): string => `${config.relationPropertyId} ${config.targetPropertyId} ${config.function}`;

type Input = { s: Scoped; collectionId: CollectionId; def: PropertyDef; existing: PropertyDefParsed | null; readable: CollectionId | null };

async function assertSources({ s, collectionId, readable }: Input, { config }: RollupDef): Promise<void> {
  const relation = await getProperty(s, config.relationPropertyId);
  if (relation?.collectionId !== collectionId || relation.def.type !== "relation") throw invalid("ROLLUP_RELATION", "Pick a relation of this database");
  const linked = relation.def.config.targetCollectionId;
  // Before looking at the property: an unreadable database never says what it holds.
  if (linked !== readable) throw invalid("ROLLUP_TARGET", "That database cannot be read");
  const target = await getProperty(s, config.targetPropertyId);
  if (target?.collectionId !== linked || rollupFunctionsFor(target.def.type).length === 0) {
    throw invalid("ROLLUP_PROPERTY", "That property cannot be rolled up");
  }
  if (!rollupFunctionsFor(target.def.type).includes(config.function)) throw invalid("ROLLUP_FUNCTION", "That calculation does not fit the property");
}

/** Checks a definition against what it replaces. A rename never needs the target: it may be closed or gone since. */
export async function checkRollup(o: Input): Promise<void> {
  const { def, existing } = o;
  if (existing !== null && existing.type !== def.type && (existing.type === "rollup" || def.type === "rollup")) {
    throw invalid("ROLLUP_TYPE_IMMUTABLE", "Can't change the type of a rollup");
  }
  if (def.type !== "rollup" || (existing?.type === "rollup" && reads(existing) === reads(def))) return;
  await assertSources(o, def);
}
