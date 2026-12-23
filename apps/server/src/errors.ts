import type { KnownErrorCode } from "@tn/core/contracts";

/**
 * Thrown by services; the HTTP, MCP and job boundaries map `code` (never `message`) to the wire.
 * `details` is for the boundary's logs and, where a code documents it, the response body.
 */
export class AppError extends Error {
  readonly code: KnownErrorCode;
  readonly details?: unknown;
  constructor(code: KnownErrorCode, message?: string, details?: unknown) {
    super(message ?? code);
    this.name = "AppError";
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
