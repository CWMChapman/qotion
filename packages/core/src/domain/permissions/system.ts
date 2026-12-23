import type { Action } from "./actions.ts";

/**
 * The only actions a system ctx (background jobs reacting to a change elsewhere, e.g. an embed or database
 * cascade) may perform. Default-deny: everything else, including `page.delete_forever`, is refused.
 */
export const SYSTEM_ALLOWED = ["page.trash", "page.restore"] as const satisfies readonly Action[];

export function isSystemAllowed(action: Action): boolean {
  return SYSTEM_ALLOWED.some((allowed) => allowed === action);
}
