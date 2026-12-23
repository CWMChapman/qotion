import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { FILES_READ_LIMIT, UPLOAD_SESSION_LIMIT, UPLOAD_USER_LIMIT } from "../../http/rate-limit.ts";
import { requireActor, requireAnySessionCtx } from "../../http/request-ctx.ts";
import type { WorkspaceAccess } from "../workspaces/index.ts";
import type { FileDownload } from "./meta.ts";
import {
  completeFileDoc,
  createFileDoc,
  getFileContentDoc,
  getFileMetaDoc,
  getFileThumbDoc,
  uploadFileContentDoc,
} from "./route-docs.ts";
import type { FilesService } from "./service.ts";

export type FilesRoutesOptions = {
  files: FilesService;
  access: WorkspaceAccess;
  /** `FILES_MAX_BYTES`: the upload route's body limit. */
  filesMaxBytes: number;
};

const OCTET = "application/octet-stream";

// The app-wide security hook (http/security.ts) sets its own Content-Security-Policy on every /api reply and,
// registered earlier, runs before ours. A served file needs the stricter `sandbox` policy to survive, so the
// download headers are re-applied in this plugin's own onSend hook.
const servedHeaders = new WeakMap<FastifyReply, Record<string, string>>();

function sendDownload(reply: FastifyReply, found: FileDownload): FastifyReply {
  if (found.kind === "redirect") return reply.redirect(found.url, 302);
  servedHeaders.set(reply, found.headers);
  return reply.headers(found.headers).send(found.stream);
}

/** `Content-Length` as a number, or undefined when missing or not a plain non-negative integer. */
function declaredLength(raw: string | undefined): number | undefined {
  return raw !== undefined && /^\d{1,15}$/.test(raw) ? Number(raw) : undefined;
}

export const filesRoutes: FastifyPluginAsync<FilesRoutesOptions> = async (app, opts) => {
  const { files, access } = opts;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  app.addHook("onSend", async (_req, reply, payload) => {
    const headers = servedHeaders.get(reply);
    if (headers !== undefined) reply.headers(headers);
    return payload;
  });

  typed.post(
    "/api/v1/workspaces/:workspaceId/files",
    { schema: createFileDoc, config: { rateLimit: UPLOAD_USER_LIMIT } },
    async (req, reply) => {
      const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
      return reply.code(201).send(await files.create(ctx, req.body));
    },
  );

  typed.post(
    "/api/v1/workspaces/:workspaceId/files/:fileId/complete",
    { schema: completeFileDoc, config: { rateLimit: UPLOAD_USER_LIMIT } },
    async (req) => {
      const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
      return files.complete(ctx, { fileId: req.params.fileId });
    },
  );

  typed.get("/api/v1/workspaces/:workspaceId/files/:fileId", { schema: getFileMetaDoc }, async (req) => {
    const ctx = await access.scopeCtx(requireActor(req), req.params.workspaceId);
    return files.getMeta(ctx, { fileId: req.params.fileId });
  });

  typed.get("/api/v1/files/:fileId", { schema: getFileContentDoc, config: { rateLimit: FILES_READ_LIMIT } }, async (req, reply) =>
    sendDownload(reply, await files.read(requireAnySessionCtx(req), { fileId: req.params.fileId })),
  );

  typed.get("/api/v1/files/:fileId/thumb", { schema: getFileThumbDoc, config: { rateLimit: FILES_READ_LIMIT } }, async (req, reply) =>
    sendDownload(reply, await files.readThumb(requireAnySessionCtx(req), { fileId: req.params.fileId })),
  );

  // The raw-body parser lives in its own scope so it applies to this one route only.
  await app.register(async (scope) => {
    scope.addContentTypeParser(OCTET, (_req, payload, done) => done(null, payload));
    scope.withTypeProvider<ZodTypeProvider>().put(
      "/api/v1/files/:fileId/content",
      {
        schema: uploadFileContentDoc,
        bodyLimit: opts.filesMaxBytes,
        config: { rateLimit: UPLOAD_SESSION_LIMIT, allowContentTypes: [OCTET] },
      },
      async (req, reply) => {
        const { fileId } = req.params;
        const contentLength = declaredLength(req.headers["content-length"]);
        await files.putContent(requireAnySessionCtx(req), { fileId, token: req.query.token, contentLength, body: req.raw });
        return reply.code(204).send();
      },
    );
  });
};
