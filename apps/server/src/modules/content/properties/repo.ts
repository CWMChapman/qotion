import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  CollectionId,
  Property,
  PropertyDef,
  PropertyId,
  RowId,
  parsePropertyDef,
  type PropertyDefParsed,
  type UserId,
} from "@tn/core/contracts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { pages } from "../pages/tables.ts";
import { lockRowsById } from "../schema/locks.ts";
import { collectionProperties, collections } from "../schema/tables.ts";
import { rowAuthors } from "../rows/public.ts";
import type { AuthorType, ConversionRow, ConvertedRow } from "./convert.ts";

export const MAX_CONVERSION_ROWS = 5_000;
const UPDATE_CHUNK_SIZE = 1_000;

export type Handle = Scoped | ScopedRead;
const ormOf = (h: Handle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);

export type PropertyRecord = {
  collectionId: CollectionId;
  def: PropertyDefParsed;
  position: string;
  version: number;
  deletedAt: Date | null;
};

function toRecord(row: {
  collectionId: string;
  def: unknown;
  position: string;
  version: number;
  deletedAt: Date | null;
}): PropertyRecord {
  return {
    collectionId: CollectionId.parse(row.collectionId),
    def: parsePropertyDef(row.def),
    position: row.position,
    version: row.version,
    deletedAt: row.deletedAt,
  };
}

export function toWireProperty(rec: PropertyRecord): Property {
  return Property.parse({
    collectionId: rec.collectionId,
    def: PropertyDef.parse(rec.def),
    position: rec.position,
    version: rec.version,
  });
}

export async function insertProperty(
  s: Scoped,
  input: { id: PropertyId; collectionId: CollectionId; def: PropertyDef; position: string },
): Promise<Property> {
  const [row] = await s.tx.orm
    .insert(collectionProperties)
    .values({
      workspaceId: s.workspaceId,
      id: input.id,
      collectionId: input.collectionId,
      def: input.def,
      position: input.position,
    })
    .returning();
  if (row === undefined) throw new Error("insertProperty: missing returning row");
  return toWireProperty(toRecord(row));
}

export async function getProperty(
  h: Handle,
  id: PropertyId,
  opts?: { includeDeleted?: boolean },
): Promise<PropertyRecord | null> {
  const where = opts?.includeDeleted
    ? and(eq(collectionProperties.workspaceId, h.workspaceId), eq(collectionProperties.id, id))
    : and(
        eq(collectionProperties.workspaceId, h.workspaceId),
        eq(collectionProperties.id, id),
        isNull(collectionProperties.deletedAt),
      );
  const [row] = await ormOf(h).select().from(collectionProperties).where(where).limit(1);
  return row === undefined ? null : toRecord(row);
}

export async function listLivePositions(s: Scoped, collectionId: CollectionId): Promise<string[]> {
  const rows = await s.tx.orm
    .select({ position: collectionProperties.position })
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.collectionId, collectionId),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .orderBy(asc(collectionProperties.position), asc(collectionProperties.id));
  return rows.map((r) => r.position);
}

/** Live properties of a collection in display order, with the position each holds. */
export async function listLiveSiblings(s: Scoped, collectionId: CollectionId): Promise<{ id: PropertyId; position: string }[]> {
  const rows = await s.tx.orm
    .select({ id: collectionProperties.id, position: collectionProperties.position })
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.collectionId, collectionId),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .orderBy(asc(collectionProperties.position), asc(collectionProperties.id));
  return rows.map((r) => ({ id: PropertyId.parse(r.id), position: r.position }));
}

/** Sets the property's position and bumps its version, so a pending If-Match write turns stale. */
export async function movePropertyPosition(s: Scoped, input: { id: PropertyId; position: string }): Promise<Property> {
  const [row] = await s.tx.orm
    .update(collectionProperties)
    .set({ position: input.position, version: sql`${collectionProperties.version} + 1` })
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.id, input.id),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .returning();
  if (row === undefined) throw new AppError("NOT_FOUND");
  return toWireProperty(toRecord(row));
}

export async function updateProperty(
  s: Scoped,
  input: { id: PropertyId; def: PropertyDef; expectedVersion: number },
): Promise<Property> {
  const [row] = await s.tx.orm
    .update(collectionProperties)
    .set({
      def: input.def,
      version: sql`${collectionProperties.version} + 1`,
    })
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.id, input.id),
        isNull(collectionProperties.deletedAt),
        eq(collectionProperties.version, input.expectedVersion),
      ),
    )
    .returning();
  if (row === undefined) throw new AppError("STALE_VERSION", "Property version mismatch");
  return toWireProperty(toRecord(row));
}

export async function softDelete(s: Scoped, id: PropertyId, at: Date): Promise<Property> {
  const [row] = await s.tx.orm
    .update(collectionProperties)
    .set({
      deletedAt: at,
      version: sql`${collectionProperties.version} + 1`,
    })
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.id, id),
        isNull(collectionProperties.deletedAt),
      ),
    )
    .returning();
  if (row === undefined) throw new AppError("NOT_FOUND");
  return toWireProperty(toRecord(row));
}

export async function countLive(s: Scoped, collectionId: CollectionId): Promise<number> {
  const [row] = await s.tx.orm
    .select({ value: count() })
    .from(collectionProperties)
    .where(
      and(
        eq(collectionProperties.workspaceId, s.workspaceId),
        eq(collectionProperties.collectionId, collectionId),
        isNull(collectionProperties.deletedAt),
      ),
    );
  return Number(row?.value ?? 0);
}

function extractPropValue(properties: unknown, propertyId: PropertyId): { present: boolean; value: unknown } {
  if (typeof properties !== "object" || properties === null || Array.isArray(properties)) {
    return { present: false, value: undefined };
  }
  if (!Object.hasOwn(properties, propertyId)) return { present: false, value: undefined };
  return { present: true, value: Reflect.get(properties, propertyId) };
}

export async function rowsForConversion(
  s: Scoped,
  collectionId: CollectionId,
  { propertyId, author }: { propertyId: PropertyId; author?: AuthorType | undefined },
): Promise<ConversionRow[]> {
  const idRows = await s.tx.orm
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.collectionId, collectionId)))
    .orderBy(asc(pages.id))
    .limit(MAX_CONVERSION_ROWS + 1);
  if (idRows.length > MAX_CONVERSION_ROWS) {
    throw new AppError("VALIDATION_FAILED", "Too many rows to convert", { reason: "CONVERSION_TOO_LARGE" });
  }
  if (idRows.length === 0) return [];
  const lockedIds = await lockRowsById(
    s,
    idRows.map((r) => RowId.parse(r.id)),
  );
  if (lockedIds.length === 0) return [];
  // An author column stores nothing, so every row takes its value from the row itself.
  if (author !== undefined) return (await rowAuthors(s, lockedIds)).map((r) => ({ rowId: r.rowId, value: r[author] }));
  const rows = await s.tx.orm
    .select({ id: pages.id, properties: pages.properties })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), inArray(pages.id, lockedIds)))
    .orderBy(asc(pages.id));
  const out: ConversionRow[] = [];
  for (const r of rows) {
    const { present, value } = extractPropValue(r.properties, propertyId);
    if (present) out.push({ rowId: RowId.parse(r.id), value });
  }
  return out;
}

/** Locks and returns only the rows whose value for `propertyId` is, or (multi-select) contains, one of `optionIds`. */
export async function rowsHoldingOptions(
  s: Scoped,
  { collectionId, propertyId, optionIds }: { collectionId: CollectionId; propertyId: PropertyId; optionIds: readonly string[] },
): Promise<ConversionRow[]> {
  if (optionIds.length === 0) return [];
  const rows = await s.tx.orm
    .select({ id: pages.id, value: sql<unknown>`${pages.properties} -> ${propertyId}::text` })
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, s.workspaceId),
        eq(pages.collectionId, collectionId),
        // `?|` matches a jsonb string as well as an array holding one.
        sql`${pages.properties} -> ${propertyId}::text ?| ${sql.param([...optionIds])}::text[]`,
      ),
    )
    .orderBy(asc(pages.id))
    .limit(MAX_CONVERSION_ROWS + 1)
    .for("update");
  if (rows.length > MAX_CONVERSION_ROWS) {
    throw new AppError("VALIDATION_FAILED", "Too many rows to convert", { reason: "CONVERSION_TOO_LARGE" });
  }
  return rows.map((r) => ({ rowId: RowId.parse(r.id), value: r.value }));
}

export async function applyConvertedValues(
  s: Scoped,
  updates: readonly ConvertedRow[],
  input: { propertyId: PropertyId; actor: UserId; at: Date },
): Promise<number> {
  if (updates.length === 0) return 0;
  for (let i = 0; i < updates.length; i += UPDATE_CHUNK_SIZE) {
    const chunk = updates.slice(i, i + UPDATE_CHUNK_SIZE).map((u) => ({
      id: u.rowId,
      has_val: u.value !== null,
      val: u.value,
    }));
    await s.tx.orm.execute(sql`
      UPDATE pages AS p
      SET
        properties = CASE
          WHEN v.has_val THEN jsonb_set(p.properties, ARRAY[${input.propertyId}]::text[], v.val, true)
          ELSE p.properties - ${input.propertyId}::text
        END,
        prop_versions = jsonb_set(
          p.prop_versions,
          ARRAY[${input.propertyId}]::text[],
          jsonb_build_object('v', p.version + 1, 'by', ${input.actor}::text),
          true
        ),
        version = p.version + 1,
        updated_by = ${input.actor},
        updated_at = ${input.at}
      FROM jsonb_to_recordset(${JSON.stringify(chunk)}::jsonb) AS v(id text, has_val boolean, val jsonb)
      WHERE p.workspace_id = ${s.workspaceId}
        AND p.id = v.id
    `);
  }
  return updates.length;
}

/**
 * Gives every existing row (trashed ones too) a new status property's default, so none sits under "No Status".
 * Idempotent: a row that already holds the property is left alone. Not an edit, so `updated_at/by` stay.
 * A collection over `MAX_CONVERSION_ROWS` is not backfilled, which bounds the write tx and its jobs.
 */
export async function fillStatusDefault(
  s: Scoped,
  input: { collectionId: CollectionId; propertyId: PropertyId; optionId: string; actor: UserId },
): Promise<RowId[]> {
  const { propertyId } = input;
  const inCollection = and(eq(pages.workspaceId, s.workspaceId), eq(pages.collectionId, input.collectionId));
  const sized = await s.tx.orm.select({ id: pages.id }).from(pages).where(inCollection).limit(MAX_CONVERSION_ROWS + 1);
  if (sized.length > MAX_CONVERSION_ROWS) return [];
  const done = await s.tx.orm
    .update(pages)
    .set({
      properties: sql`jsonb_set(${pages.properties}, ARRAY[${propertyId}]::text[], to_jsonb(${input.optionId}::text), true)`,
      propVersions: sql`jsonb_set(${pages.propVersions}, ARRAY[${propertyId}]::text[], jsonb_build_object('v', ${pages.version} + 1, 'by', ${input.actor}::text), true)`,
      version: sql`${pages.version} + 1`,
    })
    .where(
      and(inCollection, sql`NOT jsonb_exists(${pages.properties}, ${propertyId}::text)`),
    )
    .returning({ id: pages.id });
  return done.map((r) => RowId.parse(r.id));
}

export async function touchCollection(
  s: Scoped,
  collectionId: CollectionId,
  opts: { at: Date; conversionAt?: Date },
): Promise<number> {
  const [row] = await s.tx.orm
    .update(collections)
    .set({
      version: sql`${collections.version} + 1`,
      updatedAt: opts.at,
      ...(opts.conversionAt === undefined ? {} : { lastConversionAt: opts.conversionAt }),
    })
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, collectionId)))
    .returning({ version: collections.version });
  if (row === undefined) throw new AppError("NOT_FOUND");
  return row.version;
}

/** Looks up property display names by id within the workspace (including deleted properties for history). */
export async function listPropertyNamesByIds(
  h: Handle,
  ids: readonly PropertyId[],
): Promise<Map<PropertyId, string>> {
  if (ids.length === 0) return new Map();
  const rows = await ormOf(h)
    .select({ id: collectionProperties.id, def: collectionProperties.def })
    .from(collectionProperties)
    .where(and(eq(collectionProperties.workspaceId, h.workspaceId), inArray(collectionProperties.id, [...ids])));
  const out = new Map<PropertyId, string>();
  for (const row of rows) {
    const def = parsePropertyDef(row.def);
    out.set(PropertyId.parse(row.id), def.name);
  }
  return out;
}
