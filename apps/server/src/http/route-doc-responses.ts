import { ApiError, Redirect, type KnownErrorCode } from "@tn/core/contracts";
import { z } from "zod";
import { errorStatuses } from "./route-doc-errors.ts";
import type { BinaryDoc, HttpMethod, RouteAuth, RouteResponse } from "./route-doc-types.ts";

// Builds the `response` map (and the binary request schema) of a documented route.

// The Zod provider needs *some* schema for every response entry. A 204 never serializes a body, and
// the served spec drops this placeholder's `content` again (openapi.ts `injectExample`).
const NO_CONTENT_SCHEMA = z.null();

function content(schema: z.ZodType, description: string): unknown {
  return { description, content: { "application/json": { schema } } };
}

// Binary payloads (request and response) are documented, never validated or serialised: a Buffer or stream
// reply skips the serializer, and the raw request body is read by the handler. `z.any()` therefore accepts
// whatever the content-type parser hands over, while the meta turns it into `type: string, format: binary`.
export const binarySchema = (description: string): z.ZodType => z.any().meta({ type: "string", format: "binary", description });

function binaryContent(binary: BinaryDoc): unknown {
  return { description: binary.description, content: { [binary.contentType]: { schema: binarySchema(binary.description) } } };
}

function redirectContent(description: string): unknown {
  return {
    description,
    headers: { Location: { description: "Where the client goes next", schema: { type: "string" } } },
    content: { "application/json": { schema: Redirect } },
  };
}

function successResponses(success: RouteResponse<z.ZodType>): Record<number, unknown> {
  if ("binary" in success) {
    const out: Record<number, unknown> = { 200: binaryContent(success.binary) };
    if (success.redirectStatus !== undefined) {
      out[success.redirectStatus] = redirectContent("Redirects to where the bytes are served (see Location)");
    }
    return out;
  }
  return {
    [success.status]:
      success.status === 302
        ? redirectContent(success.description)
        : content("schema" in success ? success.schema : NO_CONTENT_SCHEMA, success.description),
  };
}

export function buildResponses(
  doc: {
    auth: RouteAuth;
    method?: HttpMethod | undefined;
    errors: readonly KnownErrorCode[];
    params?: z.ZodType | undefined;
    querystring?: z.ZodType | undefined;
    body?: z.ZodType | undefined;
    headers?: z.ZodObject | undefined;
    rawBody?: BinaryDoc | undefined;
    response: RouteResponse<z.ZodType>;
  },
  pinned: boolean,
): Record<number, unknown> {
  const response: Record<number, unknown> = successResponses(doc.response);
  const statuses = errorStatuses({
    errors: doc.errors,
    hasInput:
      doc.params !== undefined || doc.querystring !== undefined || doc.body !== undefined || doc.headers !== undefined,
    auth: doc.auth,
    pinned,
    nonGet: (doc.method ?? (doc.body !== undefined ? "POST" : "GET")) !== "GET",
  });
  for (const [status, codes] of statuses) response[status] = content(ApiError, codes.join(", "));
  return response;
}
