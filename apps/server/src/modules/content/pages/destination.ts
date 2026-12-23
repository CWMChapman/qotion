import type { PageId, TeamId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { AppError } from "../../../errors.ts";
import type { OpSupport } from "./op-support.ts";
import { getPage, listChildrenPositions } from "./repo.ts";
import type { DestinationInput } from "./tree-rules.ts";

/** The team a create or move is judged in: the parent page's team when there is one. */
export async function destinationTeam(sup: OpSupport, ctx: ServiceCtx, input: DestinationInput): Promise<TeamId> {
  if (input.parentPageId === null) return input.teamId;
  const parent = await sup.deps.pagesPort.getFacts(input.parentPageId);
  if (parent === null || parent.workspaceId !== ctx.workspaceId) throw new AppError("NOT_FOUND");
  return parent.teamId;
}

/** The parent row and the destination's siblings (without `movingId`), read inside the write transaction. */
export async function loadDestination(s: Scoped, input: DestinationInput, movingId: PageId | null) {
  const parent = input.parentPageId === null ? null : await getPage(s, input.parentPageId);
  if (input.parentPageId !== null && parent === null) throw new AppError("NOT_FOUND");
  const all = await listChildrenPositions(s, { teamId: input.teamId, parentPageId: input.parentPageId });
  return { parent, siblings: all.filter((sibling) => sibling.id !== movingId) };
}
