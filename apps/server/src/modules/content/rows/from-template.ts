import { and, eq } from "drizzle-orm";
import {
  PageId,
  isComputedPropertyType,
  type CollectionId,
  type PropertyId,
  type PropertyValue,
  type RowId,
} from "@tn/core/contracts";
import { richTextFromPlain } from "@tn/core/domain";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import { clonePageDoc } from "../pages/duplicate-doc.ts";
import { duplicateLinkedViews, enqueueDeriveBlocks, type DuplicateCtx } from "../pages/duplicate-helpers.ts";
import { pages } from "../pages/tables.ts";
import type { CollectionSchema } from "../schema/read.ts";
import { parseStoredProps } from "./lww.ts";

export type RowTemplate = {
  id: PageId;
  title: string;
  properties: unknown;
  format: { icon: string | null; fullWidth: boolean; smallText: boolean; cover: unknown };
};

/** A live template of this database; anything else (a row, another database's template, deleted) is 404. */
export async function loadRowTemplate(s: Scoped, collectionId: CollectionId, templateId: PageId): Promise<RowTemplate> {
  const [row] = await s.tx.orm
    .select()
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, s.workspaceId),
        eq(pages.id, templateId),
        eq(pages.collectionId, collectionId),
        eq(pages.parentType, "template"),
      ),
    )
    .limit(1)
    .for("share");
  if (row === undefined || row.trashedAt !== null) throw new AppError("NOT_FOUND", "Template not found");
  const { title, properties, icon, fullWidth, smallText, cover } = row;
  return { id: PageId.parse(row.id), title, properties, format: { icon, fullWidth, smallText, cover } };
}

/**
 * The values a new row starts with: the template's stored values of live, writable properties, as stored (no
 * re-validation). `pages.title` is the template's title (a rename does not touch the stored title value).
 */
export function templatedProps(template: RowTemplate, schema: CollectionSchema): Record<PropertyId, PropertyValue> {
  const stored = parseStoredProps(template.properties);
  const out: Record<PropertyId, PropertyValue> = {};
  for (const def of schema.properties) {
    if (isComputedPropertyType(def.type)) continue;
    const value = stored[def.id];
    if (value !== undefined) out[def.id] = value;
  }
  if (schema.titlePropertyId !== null) {
    if (template.title === "") delete out[schema.titlePropertyId];
    else out[schema.titlePropertyId] = richTextFromPlain(template.title);
  }
  return out;
}

/** Gives the new row (inserted without a body) a copy of the template's body and linked views. No comments (D7). */
export async function copyTemplateBody(s: Scoped, ctx: DuplicateCtx, o: { templateId: PageId; rowId: RowId }): Promise<void> {
  const ids = { sourcePageId: o.templateId, targetPageId: PageId.parse(o.rowId) };
  const linkedViewMap = await duplicateLinkedViews(s, { ctx, ...ids });
  await clonePageDoc(s, { ...ids, inlineDbMap: new Map(), linkedViewMap, at: ctx.at });
  await enqueueDeriveBlocks(s, ctx.jobs, ids.targetPageId);
}
