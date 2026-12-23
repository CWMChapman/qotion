import type { KnownErrorCode } from "@tn/core/contracts";
import type { FastifySchema } from "fastify";
import { z } from "zod";
import { binarySchema, buildResponses } from "./route-doc-responses.ts";
import { API_TAGS } from "./route-doc-tags.ts";
import { isRouteAuth, type BinaryDoc, type HttpMethod, type RouteAuth, type RouteResponse } from "./route-doc-types.ts";
import { requestHeaders } from "./route-headers.ts";

export { API_TAGS } from "./route-doc-tags.ts";
export { ROUTE_AUTHS, isRouteAuth } from "./route-doc-types.ts";
export type { BinaryDoc, HttpMethod, RouteAuth, RouteResponse } from "./route-doc-types.ts";

// `Redirect` (response schema of a documented 302) lives in contracts: one schema per concept.

export class RouteDocError extends Error {
  readonly code: "ROUTE_WITHOUT_DOCS" | "INVALID_ROUTE_DOC" | "DUPLICATE_OPERATION_ID";
  readonly route: string;
  constructor(code: RouteDocError["code"], route: string, message: string) {
    super(message);
    this.name = "RouteDocError";
    this.code = code;
    this.route = route;
  }
}

export interface RouteDoc<
  P extends z.ZodType | undefined,
  Q extends z.ZodType | undefined,
  B extends z.ZodType | undefined,
  R extends z.ZodType,
> {
  /** camelCase, unique. */
  operationId: string;
  /** ≤ 80 chars. */
  summary: string;
  /** ≥ 20 chars: behaviour, side effects, permissions. */
  description: string;
  tags: [keyof typeof API_TAGS, ...string[]];
  auth: RouteAuth;
  /** Default: non-GET when a `body` schema is declared, else GET. State it for bodiless non-GET routes. */
  method?: HttpMethod;
  params?: P;
  querystring?: Q;
  body?: B;
  /** Extra request headers (e.g. `IfMatchHeaders`), merged with the account pin headers of session routes. Declare them optional: a route decides what a missing one means. */
  headers?: z.ZodObject;
  /** A raw request body (e.g. an upload); mutually exclusive with `body`. Documented as `format: binary`. */
  rawBody?: BinaryDoc;
  response: RouteResponse<R>;
  /**
   * Plus auto: VALIDATION_FAILED (any input), UNAUTHENTICATED (auth ≠ public), INTERNAL and
   * RATE_LIMITED (always), ACCOUNT_REQUIRED / ACCOUNT_NOT_SIGNED_IN / ACCOUNT_MISMATCH (session auth only,
   * never `device` or `signedUpload`), ORIGIN_REJECTED / UNSUPPORTED_MEDIA_TYPE / PAYLOAD_TOO_LARGE (non-GET).
   */
  errors: KnownErrorCode[];
}

/** What the registry remembers about a documented route (examples are injected from here). */
export interface DocumentedOperation {
  operationId: string;
  summary: string;
  description: string;
  auth: RouteAuth;
  status: 200 | 201 | 204 | 302;
  /** Undefined for a 204/302 (no body) and for a binary response. */
  example: unknown;
  /** The errors the route declared itself (the automatic ones are not listed). */
  errors: readonly KnownErrorCode[];
  binary?: BinaryDoc;
  redirectStatus?: 302;
  rawBody?: BinaryDoc;
}

const registry = new Map<string, DocumentedOperation>();

// Identity of every schema routeSchema() returned: the boot guard accepts only these objects, so a
// hand-written `{ operationId }` that borrows a registered id cannot pass for documentation.
const documentedSchemas = new WeakSet<object>();

export const isDocumentedSchema = (schema: unknown): boolean =>
  typeof schema === "object" && schema !== null && documentedSchemas.has(schema);

export function documentedOperations(): ReadonlyMap<string, DocumentedOperation> {
  return registry;
}

const SUMMARY_MAX = 80;
const DESCRIPTION_MIN = 20;
const CAMEL_CASE = /^[a-z][A-Za-z0-9]*$/;

const SECURITY: Readonly<Record<RouteAuth, ReadonlyArray<Record<string, string[]>>>> = {
  public: [],
  device: [{ session: [] }],
  session: [{ session: [] }],
  session_or_token: [{ session: [] }, { bearer: [] }],
  signedUpload: [{ session: [] }],
};

function invalid(operationId: string, message: string): RouteDocError {
  return new RouteDocError("INVALID_ROUTE_DOC", operationId, `routeSchema(${operationId}): ${message}`);
}

interface ValidatedDoc {
  operationId: string;
  summary: string;
  description: string;
  tags: readonly string[];
  auth: RouteAuth;
  body?: z.ZodType | undefined;
  rawBody?: BinaryDoc | undefined;
  method?: HttpMethod | undefined;
  response: RouteResponse<z.ZodType>;
}

function validateRequestKind(doc: ValidatedDoc): void {
  const id = doc.operationId;
  if (!isRouteAuth(doc.auth)) throw invalid(id, `unknown auth "${String(doc.auth)}"`);
  if (doc.auth === "signedUpload" && doc.method !== "PUT") throw invalid(id, "a signedUpload route must declare method PUT");
  if (doc.rawBody === undefined) return;
  if (doc.body !== undefined) throw invalid(id, "body and rawBody are mutually exclusive");
  if (doc.method !== "POST" && doc.method !== "PUT" && doc.method !== "PATCH") {
    throw invalid(id, "a rawBody route must declare method POST, PUT or PATCH");
  }
}

function validateDoc(doc: ValidatedDoc): void {
  const id = doc.operationId;
  validateRequestKind(doc);
  if (!CAMEL_CASE.test(id)) throw invalid(id, "operationId must be camelCase");
  if (doc.summary.length === 0 || doc.summary.length > SUMMARY_MAX) {
    throw invalid(id, `summary must be 1–${SUMMARY_MAX} characters`);
  }
  if (doc.description.length < DESCRIPTION_MIN) {
    throw invalid(id, `description must be at least ${DESCRIPTION_MIN} characters`);
  }
  for (const tag of doc.tags) if (!(tag in API_TAGS)) throw invalid(id, `tag "${tag}" is not declared in API_TAGS`);
  if (!("schema" in doc.response)) return;
  const parsed = doc.response.schema.safeParse(doc.response.example);
  if (!parsed.success) throw invalid(id, `response example does not parse with its schema: ${parsed.error.message}`);
}

/** Same shape as a FastifySchema, with the request schemas typed so handlers infer their input. */
export type DocumentedSchema<
  P extends z.ZodType | undefined,
  Q extends z.ZodType | undefined,
  B extends z.ZodType | undefined,
> = FastifySchema & {
  operationId: string;
  summary: string;
  description: string;
  tags: string[];
  security: Array<Record<string, string[]>>;
} & (P extends z.ZodType ? { params: P } : unknown) &
  (Q extends z.ZodType ? { querystring: Q } : unknown) &
  (B extends z.ZodType ? { body: B } : unknown);

const redirectOf = (r: { redirectStatus?: 302 }): { redirectStatus?: 302 } =>
  r.redirectStatus === undefined ? {} : { redirectStatus: r.redirectStatus };

/** What the registry keeps about a route: the response/example shape and the errors it declared itself. */
function documentedRecord(doc: RouteDoc<z.ZodType | undefined, z.ZodType | undefined, z.ZodType | undefined, z.ZodType>): DocumentedOperation {
  const { response } = doc;
  return {
    operationId: doc.operationId,
    summary: doc.summary,
    description: doc.description,
    auth: doc.auth,
    status: response.status,
    example: "example" in response ? response.example : undefined,
    errors: [...doc.errors],
    ...("binary" in response ? { binary: response.binary, ...redirectOf(response) } : {}),
    ...(doc.rawBody !== undefined ? { rawBody: doc.rawBody } : {}),
  };
}

function register(record: DocumentedOperation): void {
  const known = registry.get(record.operationId);
  // Test apps rebuild the same routes many times; only a *different* route reusing an id is a bug.
  if (known !== undefined && (known.summary !== record.summary || known.description !== record.description)) {
    throw new RouteDocError("DUPLICATE_OPERATION_ID", record.operationId, `operationId "${record.operationId}" is already used`);
  }
  registry.set(record.operationId, record);
}

/**
 * The ONLY way to declare an /api/v1 route schema. Validates the doc at call time, records it
 * (the served spec's examples and the onRoute guard read the record), and returns the Fastify schema.
 */
export function routeSchema<
  P extends z.ZodType | undefined = undefined,
  Q extends z.ZodType | undefined = undefined,
  B extends z.ZodType | undefined = undefined,
  R extends z.ZodType = z.ZodType,
>(doc: RouteDoc<P, Q, B, R>): DocumentedSchema<P, Q, B> {
  validateDoc(doc);
  register(documentedRecord(doc));

  const pinned = doc.auth === "session" || doc.auth === "session_or_token";
  const response = buildResponses(doc, pinned);
  const schema: FastifySchema & Record<string, unknown> = {
    operationId: doc.operationId,
    summary: doc.summary,
    description: doc.description,
    tags: [...doc.tags],
    security: SECURITY[doc.auth].map((entry) => ({ ...entry })),
    response,
  };
  const headers = requestHeaders(doc.headers, pinned);
  if (headers !== undefined) schema["headers"] = headers;
  if (doc.params !== undefined) schema["params"] = doc.params;
  if (doc.querystring !== undefined) schema["querystring"] = doc.querystring;
  if (doc.body !== undefined) schema["body"] = doc.body;
  if (doc.rawBody !== undefined) {
    schema["body"] = binarySchema(doc.rawBody.description);
    schema["consumes"] = [doc.rawBody.contentType];
  }
  documentedSchemas.add(schema);
  return schemaWithTypes<P, Q, B>(schema);
}

// Why this indirection: the request schemas were attached dynamically above; their static types
// are exactly P/Q/B, which `DocumentedSchema` states. A type guard cannot express that, and the
// repo bans `as`, so the narrowing lives in one overload-style declaration.
function schemaWithTypes<
  P extends z.ZodType | undefined,
  Q extends z.ZodType | undefined,
  B extends z.ZodType | undefined,
>(schema: FastifySchema & Record<string, unknown>): DocumentedSchema<P, Q, B>;
function schemaWithTypes(schema: FastifySchema & Record<string, unknown>): unknown {
  return schema;
}
