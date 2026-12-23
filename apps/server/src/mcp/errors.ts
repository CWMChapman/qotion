import { ZodError } from "zod";
import { AppError } from "../errors.ts";

export interface ToolErrorResult {
  isError: true;
  content: [{ type: "text"; text: string }];
  [key: string]: unknown;
}

/** The wire error of a failed tool call; its code and message are safe to log. */
export function formatErrorPayload(err: unknown): { code: string; message: string; details?: unknown } {
  if (err instanceof AppError) {
    return {
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    };
  }
  if (err instanceof ZodError) {
    return {
      code: "VALIDATION_FAILED",
      message: "Invalid tool input",
      details: err.issues.map((issue) => ({ path: issue.path.join(".") })),
    };
  }
  return {
    code: "INTERNAL",
    message: "Internal error",
  };
}

/**
 * Maps any error thrown during a tool call to an MCP `isError: true` result.
 * Unexpected errors are scrubbed to `INTERNAL` with no details.
 */
export function toToolError(err: unknown): ToolErrorResult {
  const error = formatErrorPayload(err);
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ error }) }],
  };
}
