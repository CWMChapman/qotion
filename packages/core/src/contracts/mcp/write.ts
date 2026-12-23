import { z } from "zod";
import {
  CreatePageParentRef,
  Id,
  MARKDOWN_MAX,
  MAX_BATCH,
  McpWarnings,
  PageCoverLink,
  PageIcon,
  PageRef,
  PropertyValues,
  TITLE_MAX,
} from "./common.ts";

const Title = z.string().max(TITLE_MAX);
const PageIds = z.array(Id).min(1).max(MAX_BATCH);

export const CreatePagesInput = z
  .strictObject({
    parent: CreatePageParentRef,
    workspace_id: Id.optional(),
    pages: z
      .array(
        z.strictObject({
          title: Title,
          icon: PageIcon.optional(),
          cover: PageCoverLink.optional(),
          properties: PropertyValues.optional(),
          content: z.string().max(MARKDOWN_MAX).optional(),
          idempotency_key: z
            .string()
            .min(1)
            .max(200)
            .optional()
            .meta({ description: "Identifies this page across retries: the same key creates it once; changed fields on a retry are ignored" }),
        }),
      )
      .min(1)
      .max(MAX_BATCH),
  })
  .meta({ id: "McpCreatePagesInput", description: "Create up to 50 pages or database rows under one parent" });
export type CreatePagesInput = z.infer<typeof CreatePagesInput>;


export const CreatePagesOutput = z
  .object({ pages: z.array(PageRef), warnings: McpWarnings })
  .meta({ id: "McpCreatePagesOutput", description: "The created pages, in input order" });
export type CreatePagesOutput = z.infer<typeof CreatePagesOutput>;

export const UpdatePageInput = z
  .strictObject({
    page_id: Id,
    title: Title.optional(),
    icon: PageIcon.nullable().optional().meta({ description: "One emoji; null removes the icon" }),
    cover: PageCoverLink.nullable().optional().meta({ description: "An https image URL; null removes the cover" }),
    properties: PropertyValues.optional(),
    content: z
      .strictObject({ mode: z.enum(["replace", "append"]), markdown: z.string().max(MARKDOWN_MAX) })
      .optional(),
  })
  .meta({ id: "McpUpdatePageInput", description: "Change a page's title, icon, cover, properties or Markdown body" });
export type UpdatePageInput = z.infer<typeof UpdatePageInput>;

export const UpdatePageOutput = PageRef.extend({ overwrote: z.array(z.string()), warnings: McpWarnings }).meta({
  id: "McpUpdatePageOutput",
  description: "The updated page and the properties whose earlier values were replaced",
});
export type UpdatePageOutput = z.infer<typeof UpdatePageOutput>;

export const MovePagesInput = z
  .strictObject({
    page_ids: PageIds,
    new_parent: z.union([z.strictObject({ page_id: Id }), z.strictObject({ team_id: Id })]),
  })
  .meta({ id: "McpMovePagesInput", description: "Move up to 50 pages under a page or into a team" });
export type MovePagesInput = z.infer<typeof MovePagesInput>;

export const MovePagesOutput = z
  .object({ moved: z.array(Id) })
  .meta({ id: "McpMovePagesOutput", description: "Ids of the pages that were moved" });
export type MovePagesOutput = z.infer<typeof MovePagesOutput>;

export const ArchivePagesInput = z
  .strictObject({ page_ids: PageIds })
  .meta({ id: "McpArchivePagesInput", description: "Move up to 50 pages to the trash (they can be restored)" });
export type ArchivePagesInput = z.infer<typeof ArchivePagesInput>;

export const ArchivePagesOutput = z
  .object({ archived: z.array(Id) })
  .meta({ id: "McpArchivePagesOutput", description: "Ids of the pages that were archived" });
export type ArchivePagesOutput = z.infer<typeof ArchivePagesOutput>;

export const RestorePagesInput = z
  .strictObject({ page_ids: PageIds })
  .meta({ id: "McpRestorePagesInput", description: "Restore up to 50 trashed pages, rows or databases" });
export type RestorePagesInput = z.infer<typeof RestorePagesInput>;

export const RestorePagesOutput = z
  .object({
    results: z.array(
      z.object({
        id: Id,
        restored: z.boolean(),
        restored_to: z
          .enum(["original", "team-root"])
          .optional()
          .meta({ description: "team-root when the original parent is gone" }),
        error: z.object({ code: z.string(), message: z.string() }).optional(),
      }),
    ),
  })
  .meta({ id: "McpRestorePagesOutput", description: "One result per requested id, in input order" });
export type RestorePagesOutput = z.infer<typeof RestorePagesOutput>;
