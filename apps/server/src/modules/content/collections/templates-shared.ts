// Reads, the lock and the event every template op shares (`templates.ts`, `templates-default.ts`).
import { and, asc, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { CollectionId, PageId, storedCollectionTemplatesChanged, type CreateTemplateBody, type ListTemplatesResponse, type MoveTemplateBody, type SetDefaultTemplateBody, type TemplateSummary } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped, ScopedRead } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import type { OpSupport } from "../pages/op-support.ts";
import { toRow, type PageRow } from "../pages/repo.ts";
import { collections, pages } from "../pages/tables.ts";
import { lockDbPage } from "../schema/locks.ts";
import { loadCollectionSchema, type CollectionSchema } from "../schema/read.ts";
import { bumpCollectionVersion } from "../schema/templates-version.ts";

export type CollectionInput = { collectionId: CollectionId };
export type TemplateInput = CollectionInput & { templateId: PageId };
export type CreateTemplateInput = CreateTemplateBody & CollectionInput;
export type MoveTemplateInput = MoveTemplateBody & TemplateInput;
export type SetDefaultTemplateInput = SetDefaultTemplateBody & CollectionInput;

type Handle = Scoped | ScopedRead;
const ormOf = (h: Handle): NodePgDatabase => ("tx" in h ? h.tx.orm : h.orm);
export const toTemplate = ({ id, title, icon, position }: PageRow): TemplateSummary => ({ id, title, icon, position });

export async function listTemplatePages(h: Handle, collectionId: CollectionId): Promise<PageRow[]> {
  const rows = await ormOf(h)
    .select()
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, h.workspaceId),
        eq(pages.collectionId, collectionId),
        eq(pages.parentType, "template"),
        isNull(pages.trashedAt),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.id));
  return rows.map(toRow);
}

export async function readTemplate(h: Handle, input: TemplateInput): Promise<PageRow> {
  const found = (await listTemplatePages(h, input.collectionId)).find((t) => t.id === input.templateId);
  if (found === undefined) throw new AppError("NOT_FOUND", "Template not found");
  return found;
}

/** A stored default that no longer resolves to a template reads as Empty. */
export async function listResponse(h: Handle, collectionId: CollectionId): Promise<ListTemplatesResponse> {
  const templates = (await listTemplatePages(h, collectionId)).map(toTemplate);
  const [col] = await ormOf(h)
    .select({ defaultTemplateId: collections.defaultTemplateId })
    .from(collections)
    .where(and(eq(collections.workspaceId, h.workspaceId), eq(collections.id, collectionId)));
  const found = templates.find((t) => t.id === col?.defaultTemplateId);
  return { templates, defaultTemplateId: found?.id ?? null };
}

/** Lock order: DB page FOR SHARE -> collections FOR UPDATE (serialises template writes of one database). */
export async function lockDatabase(s: Scoped, collectionId: CollectionId): Promise<CollectionSchema> {
  await lockDbPage(s, collectionId, "share");
  const schema = await loadCollectionSchema(s, collectionId, { lock: "update" });
  if (schema === null) throw new AppError("NOT_FOUND");
  if (schema.trashedAt !== null) throw new AppError("PAGE_TRASHED");
  return schema;
}

export async function changed(ctx: ServiceCtx, s: Scoped, schema: CollectionSchema) {
  const version = await bumpCollectionVersion(s, schema.id, ctx.now);
  return storedCollectionTemplatesChanged(schema.teamId, { collectionId: schema.id, version });
}

export const databaseFacts =
  <I extends CollectionInput>(sup: OpSupport) =>
  (ctx: ServiceCtx, input: I) =>
  sup.pageFacts(ctx, PageId.parse(input.collectionId));
