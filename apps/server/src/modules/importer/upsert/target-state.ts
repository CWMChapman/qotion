import type { PageId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { ExternalRef, PagesPort } from "../../content/index.ts";
import type { TargetState } from "./types.ts";

/** Rows and the collection page share `pages`: a foreign or unknown page counts as missing. */
export async function pageState(pages: PagesPort, ctx: ServiceCtx, pageId: PageId): Promise<TargetState> {
  const facts = await pages.getFacts(pageId);
  if (facts === null || facts.workspaceId !== ctx.workspaceId) return "missing";
  return facts.trashedAt === null ? "live" : "trashed";
}

/** Properties are soft-deleted: absent from the live schema but still in the DB means trash, never resurrect. */
export function propertyState(
  ref: ExternalRef | null,
  liveIds: ReadonlySet<string>,
  collectionState: TargetState,
): TargetState {
  if (ref === null || collectionState === "missing") return "missing";
  if (collectionState === "trashed") return "trashed";
  return liveIds.has(ref.targetId) ? "live" : "trashed";
}

/** Views are hard-deleted: a ref whose target is not in the bundle is missing and gets recreated. */
export function viewState(
  ref: ExternalRef | null,
  liveIds: ReadonlySet<string>,
  collectionState: TargetState,
): TargetState {
  if (ref === null || collectionState === "missing") return "missing";
  if (collectionState === "trashed") return "trashed";
  return liveIds.has(ref.targetId) ? "live" : "missing";
}
