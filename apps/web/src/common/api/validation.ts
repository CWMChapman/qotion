// VALIDATION_FAILED carries only the invalid paths (the server never echoes values), so the user-facing text is written here.
import { ApiError } from "./errors.ts";

export type FieldErrors = Readonly<Partial<Record<string, string>>>;

const FIELD_TEXT: Readonly<Record<string, string>> = {
  email: "Enter a valid email address.",
  name: "Check the name and try again.",
  icon: "Choose a different icon.",
  expiresAt: "Choose a valid expiry date.",
};
const GENERIC_TEXT = "Some of what you entered was not accepted. Check it and try again.";

/** `details` is `[{ in: "body", path: "/name" }]`; the field is the first path segment. */
function fieldsIn(details: unknown): FieldErrors {
  if (!Array.isArray(details)) return {};
  const fields: Record<string, string> = {};
  for (const issue of details.values()) {
    if (typeof issue !== "object" || issue === null || !("path" in issue) || typeof issue.path !== "string") continue;
    const field = issue.path.split("/")[1];
    if (field !== undefined && field !== "") fields[field] = FIELD_TEXT[field] ?? `Check the ${field} field and try again.`;
  }
  return fields;
}

export function validationMessage(details: unknown): string {
  const messages = Object.values(fieldsIn(details));
  return messages.length === 0 ? GENERIC_TEXT : messages.join(" ");
}

/** Per-field messages of a failed request; empty for any other error. */
export function fieldErrors(err: unknown): FieldErrors {
  return err instanceof ApiError && err.code === "VALIDATION_FAILED" ? fieldsIn(err.details) : {};
}
