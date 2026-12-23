import { useState } from "react";

/**
 * Says whether a tab's store error belongs to a load or a revoke. The stores keep their rows across loads,
 * so the rows can't tell the two apart.
 */
export function useLastAction(contextKey: string): {
  wasRevoke: boolean;
  markRevoke: () => void;
  markLoad: () => void;
} {
  const [revokedIn, setRevokedIn] = useState<string | null>(null);
  // A context switch reloads, so an earlier revoke no longer explains the error.
  if (revokedIn !== null && revokedIn !== contextKey) setRevokedIn(null);
  return {
    wasRevoke: revokedIn !== null,
    markRevoke: () => setRevokedIn(contextKey),
    markLoad: () => setRevokedIn(null),
  };
}
