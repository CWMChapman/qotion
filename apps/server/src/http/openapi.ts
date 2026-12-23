import fastifySwagger, { type SwaggerTransformObject } from "@fastify/swagger";
import ScalarApiReference from "@scalar/fastify-api-reference";
import { OpenApiDocument } from "@tn/core/contracts";
import type { FastifyInstance, RouteOptions } from "fastify";
import fp from "fastify-plugin";
import {
  jsonSchemaTransform,
  createJsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { globalRegistry } from "zod";
import { API_TAGS, RouteDocError, documentedOperations, isDocumentedSchema, routeSchema } from "./route-doc.ts";

export { RouteDocError } from "./route-doc.ts";

const DOCS_PREFIX = "/api/docs";
const SPEC_INFO = { title: "Qotion API", version: "1" };
/** Session cookie name documented when the caller does not pass the real one (Better Auth's configured name). */
const DEFAULT_SESSION_COOKIE = "__Host-tn.session_token";
/** Routes outside /api that must carry docs too. */
const GUARDED_EXACT_PATHS: ReadonlySet<string> = new Set(["/healthz", "/readyz"]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function injectExample(op: unknown): void {
  if (!isRecord(op) || typeof op["operationId"] !== "string") return;
  const documented = documentedOperations().get(op["operationId"]);
  const responses = op["responses"];
  if (documented === undefined || !isRecord(responses)) return;
  const success = responses[String(documented.status)];
  if (documented.status === 204) {
    // No body: keep the description, drop the placeholder content.
    if (isRecord(success)) delete success["content"];
    return;
  }
  const json = isRecord(success) && isRecord(success["content"]) ? success["content"]["application/json"] : undefined;
  if (isRecord(json)) json["example"] = documented.example;
}

/** Writes each documented route's success example into the generated spec (side map keyed by operationId). */
function injectExamples(doc: unknown): void {
  if (!isRecord(doc) || !isRecord(doc["paths"])) return;
  for (const item of Object.values(doc["paths"])) {
    if (isRecord(item)) Object.values(item).forEach(injectExample);
  }
}

/**
 * `/api`, `/healthz` and `/readyz`, case-insensitively. Only URLs under `/api/docs` are exempt (Scalar's
 * own pages); a `hide: true` route elsewhere in the guarded scope still needs docs.
 */
function isGuardedUrl(url: string): boolean {
  const path = url.toLowerCase();
  if (GUARDED_EXACT_PATHS.has(path)) return true;
  const inApi = path === "/api" || path.startsWith("/api/");
  const isDocs = path === DOCS_PREFIX || path.startsWith(`${DOCS_PREFIX}/`);
  return inApi && !isDocs;
}

function failRoute(code: RouteDocError["code"], label: string, message: string): never {
  throw new RouteDocError(code, label, message);
}

/** The route must carry a schema made by routeSchema(), visible in the spec, for exactly one method. */
function documentedOperationId(route: RouteOptions, label: string): string {
  const schema = route.schema;
  const operationId = schema?.["operationId"];
  if (schema === undefined || typeof operationId !== "string" || !isDocumentedSchema(schema)) {
    return failRoute("ROUTE_WITHOUT_DOCS", label, `Route ${label} is not declared with routeSchema()`);
  }
  if (schema["hide"] === true) failRoute("INVALID_ROUTE_DOC", label, `Route ${label} is hidden from the spec`);
  if (Array.isArray(route.method)) {
    failRoute("INVALID_ROUTE_DOC", label, `Route ${label} must declare one method per operation`);
  }
  return operationId;
}

/** Boot guard: an undocumented route anywhere under /api fails registration. */
function addRouteGuard(app: FastifyInstance): void {
  const seen = new Map<string, { method: string; url: string }>();
  app.addHook("onRoute", (route) => {
    if (!isGuardedUrl(route.url)) return;
    const label = `${String(route.method)} ${route.url}`;
    const operationId = documentedOperationId(route, label);
    const first = seen.get(operationId);
    // Fastify's auto HEAD twin of a GET reuses the GET's schema and url.
    if (first?.method === "GET" && route.method === "HEAD" && first.url === route.url) return;
    if (first !== undefined) {
      failRoute(
        "DUPLICATE_OPERATION_ID",
        label,
        `operationId "${operationId}" already used by ${first.method} ${first.url}`,
      );
    }
    seen.set(operationId, { method: String(route.method), url: route.url });
  });
}

const SCHEMA_REF = "#/components/schemas/";

function collectRefs(node: unknown, into: Set<string>): void {
  if (Array.isArray(node)) {
    node.forEach((child) => collectRefs(child, into));
  } else if (isRecord(node)) {
    const ref = node["$ref"];
    if (typeof ref === "string" && ref.startsWith(SCHEMA_REF)) into.add(ref.slice(SCHEMA_REF.length));
    Object.values(node).forEach((child) => collectRefs(child, into));
  }
}

/**
 * The provider emits the whole contracts registry (plus an `*Input` twin of each). The public spec
 * keeps only the schemas some operation can reach, so unused stored-JSONB, job or MCP shapes never leak.
 */
function pruneComponents(doc: unknown): void {
  if (!isRecord(doc) || !isRecord(doc["components"])) return;
  const schemas = doc["components"]["schemas"];
  if (!isRecord(schemas)) return;
  const reachable = new Set<string>();
  const pending: unknown[] = [doc["paths"]];
  while (pending.length > 0) {
    const found = new Set<string>();
    collectRefs(pending.pop(), found);
    for (const name of found) {
      if (reachable.has(name)) continue;
      reachable.add(name);
      pending.push(schemas[name]);
    }
  }
  for (const name of Object.keys(schemas)) {
    if (!reachable.has(name)) delete schemas[name];
  }
}

const providerTransformObject = createJsonSchemaTransformObject({
  schemaRegistry: globalRegistry,
});

const transformObject: SwaggerTransformObject = (input) => {
  const out = providerTransformObject(input);
  injectExamples(out);
  pruneComponents(out);
  return out;
};

async function registerDocsPage(app: FastifyInstance, production: boolean): Promise<void> {
  if (production) {
    app.log.warn("API_DOCS is on in production: /api/docs is a same-origin tool, keep it behind Tailscale");
  }
  // Scalar serves its own bundled script from /api/docs/js/scalar.js (no CDN reference). Its
  // vendor defaults (telemetry, remote proxy, Ask-AI/MCP/SDK tools, same-origin test client) are
  // switched off: this page runs in the app's origin and must not phone home.
  await app.register(ScalarApiReference, {
    routePrefix: DOCS_PREFIX,
    configuration: {
      url: "/api/v1/openapi.json",
      telemetry: false,
      mcp: { disabled: true },
      showDeveloperTools: "never",
      proxyUrl: "",
      persistAuth: false,
      hideClientButton: true,
      documentDownloadType: "none",
    },
  });
}

export interface OpenapiOptions {
  apiDocs: boolean;
  /** NODE_ENV is production: serving the docs there is allowed but warned about. */
  production?: boolean;
  /** The real session cookie name; documented as `securitySchemes.session.name`. */
  sessionCookieName?: string;
}

export const openapiPlugin = fp<OpenapiOptions>(
  async (app, opts) => {
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);

    addRouteGuard(app);

    await app.register(fastifySwagger, {
      openapi: {
        openapi: "3.1.0",
        info: SPEC_INFO,
        servers: [{ url: "/" }],
        tags: Object.entries(API_TAGS).map(([name, description]) => ({
          name,
          description,
        })),
        components: {
          securitySchemes: {
            session: {
              type: "apiKey",
              in: "cookie",
              name: opts.sessionCookieName ?? DEFAULT_SESSION_COOKIE,
            },
            bearer: { type: "http", scheme: "bearer" },
          },
        },
      },
      transform: jsonSchemaTransform,
      transformObject,
    });

    app.withTypeProvider<ZodTypeProvider>().get(
      "/api/v1/openapi.json",
      {
        schema: routeSchema({
          operationId: "getOpenApi",
          summary: "Get the OpenAPI document",
          description: "Returns the OpenAPI 3.1 document describing every /api/v1 route. Public; no side effects.",
          tags: ["meta"],
          auth: "public",
          response: {
            status: 200,
            schema: OpenApiDocument,
            description: "The OpenAPI 3.1 document",
            example: { openapi: "3.1.0", info: SPEC_INFO, paths: {} },
          },
          errors: [],
        }),
      },
      async () => app.swagger(),
    );

    if (opts.apiDocs) await registerDocsPage(app, opts.production === true);
  },
  { name: "tn-openapi" },
);
