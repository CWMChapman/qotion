import { randomBytes } from "node:crypto";

/** Returns a unique `@test.local` address: `<prefix>-<6 hex chars>@test.local`. */
export function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomBytes(3).toString("hex")}@test.local`;
}
