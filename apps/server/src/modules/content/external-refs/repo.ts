import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { z } from "zod";
import type { ExternalRefMeta, WorkspaceId } from "@tn/core/contracts";
import { WorkspaceId as WorkspaceIdSchema, parseExternalRefMeta } from "@tn/core/contracts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { externalRefs } from "../tables.ts";

export type RefTarget = "collection" | "property" | "option" | "view" | "row" | "file" | "comment";

export interface ExternalRef {
  workspaceId: WorkspaceId;
  source: "notion";
  targetType: RefTarget;
  externalId: string;
  targetId: string;
  meta: ExternalRefMeta | null;
}

export type Handle = Scoped | ScopedRead;

const ormOf = (h: Handle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);

const SourceSchema = z.literal("notion");
const RefTargetSchema = z.enum(["collection", "property", "option", "view", "row", "file", "comment"]);

function toExternalRef(row: typeof externalRefs.$inferSelect): ExternalRef {
  return {
    workspaceId: WorkspaceIdSchema.parse(row.workspaceId),
    source: SourceSchema.parse(row.source),
    targetType: RefTargetSchema.parse(row.targetType),
    externalId: row.externalId,
    targetId: row.targetId,
    meta: row.meta === null ? null : parseExternalRefMeta(row.meta),
  };
}

export async function findRef(
  h: Handle,
  targetType: RefTarget,
  externalId: string,
): Promise<ExternalRef | null> {
  const [row] = await ormOf(h)
    .select()
    .from(externalRefs)
    .where(
      and(
        eq(externalRefs.workspaceId, h.workspaceId),
        eq(externalRefs.source, "notion"),
        eq(externalRefs.targetType, targetType),
        eq(externalRefs.externalId, externalId),
      ),
    )
    .limit(1);
  return row === undefined ? null : toExternalRef(row);
}

export async function findRefs(h: Handle, targetType: RefTarget): Promise<Map<string, ExternalRef>> {
  const rows = await ormOf(h)
    .select()
    .from(externalRefs)
    .where(
      and(
        eq(externalRefs.workspaceId, h.workspaceId),
        eq(externalRefs.source, "notion"),
        eq(externalRefs.targetType, targetType),
      ),
    );
  const out = new Map<string, ExternalRef>();
  for (const row of rows) {
    out.set(row.externalId, toExternalRef(row));
  }
  return out;
}

export async function upsertRef(s: Scoped, ref: Omit<ExternalRef, "workspaceId">, now: Date): Promise<void> {
  const meta = ref.meta === null ? null : parseExternalRefMeta(ref.meta);
  await s.tx.orm
    .insert(externalRefs)
    .values({
      workspaceId: s.workspaceId,
      source: ref.source,
      targetType: ref.targetType,
      externalId: ref.externalId,
      targetId: ref.targetId,
      meta,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [externalRefs.workspaceId, externalRefs.source, externalRefs.targetType, externalRefs.externalId],
      set: {
        targetId: ref.targetId,
        meta,
        updatedAt: now,
      },
    });
}
