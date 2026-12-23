import { ACCOUNT_HEADER, USER_HEADER, UserId } from "@tn/core/contracts";
import { z } from "zod";

// Documentation of the account pin. Optional in the schema on purpose: `ctxPlugin` rejects a
// missing/invalid pin with ACCOUNT_REQUIRED before validation runs, so validation must not pre-empt it.
const PIN_HEADERS = z.object({
  [ACCOUNT_HEADER]: z
    .string()
    .regex(/^[0-4]$/)
    .optional()
    .meta({ description: "Required. Index (0-4) of the device account the request acts as" }),
  [USER_HEADER]: UserId.optional().meta({ description: "Required. User id that account index must still belong to" }),
});

/** The request-header schema of a route: the account pin (session routes) plus the headers the route declares. */
export function requestHeaders(extra: z.ZodObject | undefined, pinned: boolean): z.ZodObject | undefined {
  if (!pinned) return extra;
  return extra === undefined ? PIN_HEADERS : PIN_HEADERS.extend(extra.shape);
}

