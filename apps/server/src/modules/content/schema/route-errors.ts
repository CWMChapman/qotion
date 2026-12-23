import type { KnownErrorCode } from "@tn/core/contracts";

/**
 * Base error lists for database routes (`routeSchema` auto-adds session, validation, body/header and
 * rate-limit codes).
 */
export const DB_ROUTE_ERRORS: readonly KnownErrorCode[] = ["NOT_FOUND"];

export const DB_WRITE_ROUTE_ERRORS: readonly KnownErrorCode[] = ["NOT_FOUND", "FORBIDDEN", "IDEMPOTENCY_CONFLICT"];

/** Rate-limit buckets, attached per route as `config.rateLimit`. */
export const DB_RATE_LIMITS = {
  read: { bucket: "db-read", max: 300, windowMs: 60_000, keyBy: "user" },
  write: { bucket: "db-write", max: 600, windowMs: 60_000, keyBy: "user" },
  schema: { bucket: "db-schema", max: 30, windowMs: 60_000, keyBy: "user" },
} as const;
