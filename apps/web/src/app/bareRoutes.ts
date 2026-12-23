/** Route id prefixes that render outside the account gate and workspace shell (no account or workspace needed). */
const BARE_ROUTE_PREFIXES = ["account.", "oauth.", "invite"] as const;

/** True when the route id must render bare: `account.*`, `oauth.*`, and the `invite` landing and token routes. */
export function isBareRoute(routeId: string): boolean {
  return BARE_ROUTE_PREFIXES.some((prefix) => routeId.startsWith(prefix));
}
