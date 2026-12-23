import { ERROR_STATUS, type KnownErrorCode } from "@tn/core/contracts";
import type { RouteAuth } from "./route-doc-types.ts";

// Which error codes a route documents, grouped by status (the automatic ones plus the declared ones).

export function errorStatuses(doc: {
  errors: readonly KnownErrorCode[];
  hasInput: boolean;
  auth: RouteAuth;
  pinned: boolean;
  nonGet: boolean;
}): Map<number, KnownErrorCode[]> {
  const codes = new Set<KnownErrorCode>(doc.errors);
  if (doc.hasInput) codes.add("VALIDATION_FAILED");
  if (doc.auth !== "public") codes.add("UNAUTHENTICATED");
  if (doc.pinned) {
    codes.add("ACCOUNT_REQUIRED");
    codes.add("ACCOUNT_NOT_SIGNED_IN");
    codes.add("ACCOUNT_MISMATCH");
  }
  if (doc.nonGet) {
    codes.add("ORIGIN_REJECTED");
    codes.add("UNSUPPORTED_MEDIA_TYPE");
    codes.add("PAYLOAD_TOO_LARGE");
  }
  codes.add("RATE_LIMITED");
  codes.add("INTERNAL");
  const byStatus = new Map<number, KnownErrorCode[]>();
  for (const code of codes) {
    const status = ERROR_STATUS[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return new Map([...byStatus].sort(([a], [b]) => a - b));
}
