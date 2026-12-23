import { z } from "zod";
import { ImportReport } from "./report.ts";

export const TestImportRequest = z
  .object({
    workspaceSlug: z.string().min(1).max(64),
    teamName: z.string().min(1).max(80).optional(),
    dryRun: z.boolean().optional(),
    refreshBodies: z.boolean().optional(),
    fixture: z.enum(["event-planner", "task-list"]).optional(), // default event-planner
  })
  .meta({
    id: "TestImportRequest",
    description: "Test-only: run the fixture import into a workspace (never in production)",
    examples: [{ workspaceSlug: "acme", dryRun: true }],
  });
export type TestImportRequest = z.infer<typeof TestImportRequest>;

export const TestImportResponse = z
  .object({ report: ImportReport, collectionPageId: z.string().nullable() })
  .meta({
    id: "TestImportResponse",
    description: "Test-only: the import report and the page id of the imported database",
    examples: [
      {
        report: {
          v: 1,
          source: "fixture",
          databaseId: "5a1c0de0000040008000000000000001",
          dryRun: true,
          collection: { action: "create", collectionId: null, pageId: null },
          properties: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
          options: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
          views: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
          rows: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
          bodies: { written: 0, skipped: 0 },
          files: { downloaded: 0, linked: 0, failed: 0 },
          unsupported: [],
          warnings: [],
        },
        collectionPageId: null,
      },
    ],
  });
export type TestImportResponse = z.infer<typeof TestImportResponse>;
