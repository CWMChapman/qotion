import { WorkspacePageParams, WorkspaceParams } from "@tn/core/contracts";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { EXPORT_LIMIT } from "../../../http/rate-limit.ts";
import { requireActor } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import { contentDisposition } from "../../files/index.ts";
import type { WorkspaceAccess } from "../../workspaces/index.ts";
import type { ExportArchive, ExportService } from "./service.ts";

export type ExportRoutesOptions = { exports: ExportService; access: WorkspaceAccess };

const CONTENTS =
  "A ZIP with a Markdown file per page, a CSV per database, a Markdown file per row and the attachments; links between them are relative. " +
  "It holds what the caller can read, without comments, history, covers, templates or Trash. " +
  "The archive is streamed, so a failure part-way ends the response early. ";

const response = { status: 200 as const, binary: { contentType: "application/zip", description: "The ZIP archive" } };

const schemas = {
  page: routeSchema({
    operationId: "exportPage",
    summary: "Export a page and everything under it",
    description: `${CONTENTS}Includes subpages and databases at every level. Needs page.read; a page in Trash is PAGE_TRASHED.`,
    tags: ["pages"],
    auth: "session",
    params: WorkspacePageParams,
    response,
    errors: ["NOT_FOUND", "FORBIDDEN", "PAGE_TRASHED", "PAYLOAD_TOO_LARGE"],
  }),
  workspace: routeSchema({
    operationId: "exportWorkspace",
    summary: "Export a workspace",
    description: `${CONTENTS}Has a folder for each teamspace the caller belongs to and one for their private pages.`,
    tags: ["workspaces"],
    auth: "session",
    params: WorkspaceParams,
    response,
    errors: ["NOT_FOUND", "FORBIDDEN", "PAYLOAD_TOO_LARGE"],
  }),
};

function sendArchive(reply: FastifyReply, archive: ExportArchive): FastifyReply {
  return reply
    .headers({
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition("attachment", `${archive.name}.zip`),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    })
    .send(archive.stream);
}

export const exportRoutes: FastifyPluginAsync<ExportRoutesOptions> = async (app, { exports, access }) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const config = { rateLimit: EXPORT_LIMIT };

  typed.get("/api/v1/workspaces/:workspaceId/pages/:pageId/export", { schema: schemas.page, config }, async (req, reply) =>
    sendArchive(reply, await exports.page(await access.scopeCtx(requireActor(req), req.params.workspaceId), { pageId: req.params.pageId })),
  );

  typed.get("/api/v1/workspaces/:workspaceId/export", { schema: schemas.workspace, config }, async (req, reply) =>
    sendArchive(reply, await exports.workspace(await access.scopeCtx(requireActor(req), req.params.workspaceId), undefined)),
  );
};
