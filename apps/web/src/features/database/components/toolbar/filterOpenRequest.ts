import type { ViewId } from "@tn/core/contracts";

// A one-shot hand-off from the toolbar's Filter icon to the filter chip that mounts right after it.
let pending: ViewId | null = null;

export function requestFilterOpen(viewId: ViewId): void {
  pending = viewId;
}

/** True once for the view that was asked for. */
export function takeFilterOpenRequest(viewId: ViewId): boolean {
  if (pending !== viewId) return false;
  pending = null;
  return true;
}
