import { ERROR_STATUS, type ApiError } from "@tn/core/contracts";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import fp from "fastify-plugin";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { AppError } from "../errors.ts";

// Wire codes are plain strings (readers tolerate new ones), so client-error codes beyond
// contracts' KNOWN list are emitted here without touching the contracts package.
interface ClientError {
  code: string;
  message: string;
}

const CLIENT_ERRORS: Readonly<Record<number, ClientError>> = {
  400: { code: "VALIDATION_FAILED", message: "Invalid request" },
  401: { code: "UNAUTHENTICATED", message: "Authentication required" },
  403: { code: "FORBIDDEN", message: "Forbidden" },
  404: { code: "NOT_FOUND", message: "Not found" },
  409: { code: "CONFLICT", message: "Conflict" },
  413: { code: "PAYLOAD_TOO_LARGE", message: "Payload too large" },
  415: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Unsupported media type" },
  429: { code: "RATE_LIMITED", message: "Too many requests" },
};
const OTHER_CLIENT_ERROR: ClientError = {
  code: "BAD_REQUEST",
  message: "Bad request",
};

/** A 4xx status carried by a framework or plugin error, or undefined when it is not a client error. */
function clientStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("statusCode" in error)) return undefined;
  const status = error.statusCode;
  return typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 500 ? status : undefined;
}

/** `ACCOUNT_MISMATCH` → "Account mismatch". */
function humanize(code: string): string {
  const words = code.toLowerCase().split("_").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface MappedError {
  status: number;
  body: ApiError;
  /** Client mistakes log at info; everything else at error. */
  clientFault: boolean;
}

/**
 * Maps any thrown value to its wire response. Messages come from fixed tables, never from the
 * error itself (no stack traces, SQL, driver text or request paths on the wire).
 */
export function mapError(error: unknown, requestId: string): MappedError {
  if (hasZodFastifySchemaValidationErrors(error)) {
    // Paths only: issue messages can echo caller input.
    const details = error.validation.map((issue) => ({
      in: error.validationContext,
      path: issue.instancePath,
    }));
    return {
      status: 400,
      clientFault: true,
      body: {
        error: {
          code: "VALIDATION_FAILED",
          message: "Invalid request",
          details,
          requestId,
        },
      },
    };
  }
  if (error instanceof AppError) {
    // Fixed text per code: the thrown message and details stay in the logs.
    const status = ERROR_STATUS[error.code];
    return {
      status,
      clientFault: status < 500,
      body: { error: { code: error.code, message: humanize(error.code), requestId } },
    };
  }
  const status = clientStatus(error);
  if (status !== undefined) {
    const known = CLIENT_ERRORS[status] ?? OTHER_CLIENT_ERROR;
    return {
      status,
      clientFault: true,
      body: { error: { ...known, requestId } },
    };
  }
  return {
    status: 500,
    clientFault: false,
    body: { error: { code: "INTERNAL", message: "Internal error", requestId } },
  };
}

/** Sends a mapped error; the plain `FastifyReply` type keeps `code()` open to any status. */
export function sendMapped(reply: FastifyReply, mapped: MappedError): FastifyReply {
  return reply.code(mapped.status).send(mapped.body);
}

/**
 * Error mapping for every route (not encapsulated): validation and other client errors keep their
 * 4xx with a fixed body; anything else → 500 INTERNAL. The full error is logged, never sent.
 */
export const errorsPlugin: FastifyPluginAsync = fp(
  async (app) => {
    app.setErrorHandler((error, req, reply) => {
      const mapped = mapError(error, req.id);
      if (mapped.clientFault) req.log.info({ err: error }, "client error");
      else req.log.error({ err: error }, "unhandled error");
      return sendMapped(reply, mapped);
    });
  },
  { name: "tn-errors" },
);
