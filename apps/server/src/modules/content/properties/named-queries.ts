import { CollectionId, type OptionId, type PropertyDefParsed, type PropertyId, type WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { scopedRead } from "../../../db/scoped.ts";
import { loadCollectionSchema } from "../schema/read.ts";

export interface PropertySchemaRead {
  id: PropertyId;
  name: string;
  type: string;
  options: { id: OptionId; name: string }[];
}

function toPropertySchemaRead(def: PropertyDefParsed): PropertySchemaRead {
  const options =
    def.type === "select" || def.type === "multi_select" || def.type === "status"
      ? def.config.options.map((o) => ({ id: o.id, name: o.name }))
      : [];
  return { id: def.id, name: def.name, type: def.type, options };
}

/** Owner named query (not an `op`): jobs run as the system actor, which the `getSchema` op denies. */
export async function getPropertySchemas(
  db: Pick<Db, "orm">,
  opts: { workspaceId: WorkspaceId; collectionId: string },
): Promise<PropertySchemaRead[]> {
  const parsed = CollectionId.safeParse(opts.collectionId);
  if (!parsed.success) return [];
  const schema = await loadCollectionSchema(scopedRead(db.orm, opts.workspaceId), parsed.data);
  if (schema === null) return [];
  return schema.properties.map(toPropertySchemaRead);
}
