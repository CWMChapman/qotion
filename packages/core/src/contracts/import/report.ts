import { z } from "zod";

const Counts = z
  .object({
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
  })
  .meta({ id: "ImportCounts", description: "Per-kind outcome counts; `skipped` = the target is in Qotion's trash" });
export type ImportCounts = z.infer<typeof Counts>;

export const ImportReport = z
  .object({
    v: z.literal(1),
    source: z.enum(["fixture", "api"]),
    databaseId: z.string(),
    dryRun: z.boolean(),
    collection: z.object({
      action: z.enum(["create", "update", "skip"]),
      collectionId: z.string().nullable(),
      pageId: z.string().nullable(),
    }),
    properties: Counts,
    options: Counts,
    views: Counts,
    rows: Counts,
    bodies: z.object({ written: z.number().int().nonnegative(), skipped: z.number().int().nonnegative() }),
    files: z.object({
      downloaded: z.number().int().nonnegative(),
      linked: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
    unsupported: z.array(
      z.object({
        kind: z.enum(["property", "formula", "block", "filter", "view"]),
        name: z.string(),
        notionType: z.string(),
        detail: z.string(),
      }),
    ),
    warnings: z.array(z.string()),
  })
  .meta({ id: "ImportReportV1", description: "What a Notion import run did (or would do, for a dry run)" });
export type ImportReport = z.infer<typeof ImportReport>;

export const parseImportReport = (raw: unknown): ImportReport => ImportReport.parse(raw);
