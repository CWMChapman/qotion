import { z } from "zod";

export const ACCOUNT_HEADER = "x-tn-account";
export const USER_HEADER = "x-tn-user";
export const MUTATION_HEADER = "x-tn-mutation-id";
export const IF_MATCH_HEADER = "if-match";

/** `If-Match: <version>` (optionally quoted): the row/doc/prefs version a write is based on. Optional so a missing header is the route's decision. */
export const IfMatchHeaders = z.object({
  [IF_MATCH_HEADER]: z
    .string()
    .regex(/^"?\d+"?$/)
    .optional()
    .meta({ description: "Version this write is based on, e.g. 3 or \"3\"; answers 409 STALE_VERSION when it is no longer current" }),
});
export type IfMatchHeaders = z.infer<typeof IfMatchHeaders>;
