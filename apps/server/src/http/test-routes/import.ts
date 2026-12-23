import { fileURLToPath } from "node:url";
import { TestImportRequest, TestImportResponse } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError } from "../../errors.ts";
import type { ImportService, LoadFixture } from "../../modules/importer/index.ts";
import type { WorkspaceAccess, WorkspaceService } from "../../modules/workspaces/index.ts";
import { requireActor } from "../request-ctx.ts";
import { routeSchema } from "../route-doc.ts";
import { TEST_ROUTES_MARKER } from "./marker.ts";

export interface ImportTestRouteOptions {
  importer: ImportService;
  loadFixture: LoadFixture;
  access: Pick<WorkspaceAccess, "scopeCtxBySlug">;
  workspaces: Pick<WorkspaceService, "get">;
}

// The default fixture is the Event Planner; "task-list" picks the Task List export beside it.
const taskListRoot = (): string => fileURLToPath(new URL("../../../../../scripts/notion-raw/task-list", import.meta.url));

const IMPORT_TEST_SCHEMA = routeSchema({
  operationId: "importTest",
  summary: "Run test fixture import",
  description:
    "Test-only: loads the Notion fixture export and runs the importer into the target workspace team. Requires workspace owner or admin.",
  tags: ["test-only"],
  auth: "session",
  method: "POST",
  body: TestImportRequest,
  response: {
    status: 200,
    schema: TestImportResponse,
    description: "Import report and created or updated collection page id",
    example: {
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
  },
  errors: ["FORBIDDEN", "NOT_FOUND", "CONFLICT", "IMPORT_SOURCE_UNAVAILABLE", "IMPORT_SOURCE_FAILED"],
});

/** Test-only Notion fixture import route, mounted under `/api/test`. */
export const importTestRoute: FastifyPluginAsync<ImportTestRouteOptions> = async (app, opts) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.post(
    "/import",
    {
      config: { marker: TEST_ROUTES_MARKER },
      schema: IMPORT_TEST_SCHEMA,
    },
    async (req) => {
      const ctx = await opts.access.scopeCtxBySlug(requireActor(req), req.body.workspaceSlug);
      const detail = await opts.workspaces.get(ctx, undefined);
      const teamName = req.body.teamName ?? "General";
      const team = detail.teams.find((t) => t.name === teamName);
      if (team === undefined) throw new AppError("NOT_FOUND", `Team "${teamName}" not found`);
      const source = await opts.loadFixture(req.body.fixture === "task-list" ? { rootDir: taskListRoot() } : undefined);
      const report = await opts.importer.run(ctx, {
        source,
        workspaceId: ctx.workspaceId,
        teamId: team.id,
        dryRun: req.body.dryRun ?? false,
        refreshBodies: req.body.refreshBodies ?? false,
        refreshViews: false,
      });
      return { report, collectionPageId: report.collection.pageId };
    },
  );
};
