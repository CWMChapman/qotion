import { ERROR_STATUS, type ApiError } from "@tn/core/contracts";
import Fastify, { type FastifyInstance } from "fastify";
import { errorsPlugin, mapError, sendMapped } from "./errors.ts";
import { openapiPlugin } from "./openapi.ts";
import { canonicalPath, isApiPath } from "./path.ts";
import { webPlugin, type WebOptions } from "./web.ts";

const DEFAULT_BODY_LIMIT = 64 * 1024;
/** Every `/api/**` route gets this unless it declares its own `bodyLimit` (W2-F5). */
export const API_BODY_LIMIT = 64 * 1024;

export interface BaseOptions {
  logger: boolean | { level: string };
  /** Omitted: no web serving (API-only app). */
  web?: WebOptions;
  apiDocs: boolean;
  production?: boolean;
  /** IP/CIDR allowlist from env only; `true` would trust any X-Forwarded-For, so it is not accepted. */
  trustProxy?: string[];
  /** Global body cap in bytes (default 64 KiB). `/api/**` routes default to 64 KiB regardless; a route needing more raises its own `bodyLimit`. */
  bodyLimit?: number;
}

/**
 * The bare HTTP app: Fastify + errors + OpenAPI + `/api/*` not-found + optional web serving.
 * Not `ready()`: callers register their plugins first.
 */
export async function buildBase(opts: BaseOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger,
    ...(opts.trustProxy !== undefined ? { trustProxy: opts.trustProxy } : {}),
    bodyLimit: opts.bodyLimit ?? DEFAULT_BODY_LIMIT,
    // Router-level failures (bad URL, URL too long) never reach the error handler; same fixed body.
    frameworkErrors: (error, req, reply) => sendMapped(reply, mapError(error, req.id)),
  });
  // Fastify applies a hook only to routes declared after it, so this precedes every plugin the caller registers.
  app.addHook("onRoute", (route) => {
    if (route.bodyLimit === undefined && isApiPath(route.url.toLowerCase())) route.bodyLimit = API_BODY_LIMIT;
  });
  await app.register(errorsPlugin);
  await app.register(openapiPlugin, { apiDocs: opts.apiDocs, production: opts.production === true });
  // Awaited so the web plugin's onClose (vite.close) is registered before any caller's hooks.
  if (opts.web !== undefined) await app.register(webPlugin, opts.web);
  app.setNotFoundHandler(async (req, reply) => {
    if (isApiPath(canonicalPath(req.url))) {
      const body: ApiError = { error: { code: "NOT_FOUND", message: "Not found", requestId: req.id } };
      return reply.code(ERROR_STATUS.NOT_FOUND).send(body);
    }
    return reply.code(404).type("text/plain; charset=utf-8").send("Not found");
  });
  return app;
}
