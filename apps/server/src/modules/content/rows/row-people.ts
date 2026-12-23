import { PageId, type PropertyId, type PropertyValue, type RowId, type UserId } from "@tn/core/contracts";
import { peopleOf } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import type { WriteDeps } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { filterMemberIds } from "../../workspaces/index.ts";
import type { CollectionSchema } from "../schema/read.ts";

export type Assignment = { propertyId: PropertyId; userIds: UserId[] };

type Write = { schema: CollectionSchema; values: Record<PropertyId, PropertyValue | null>; stored: Record<string, unknown> };

/** Per person property, the ids this write names that the row did not already hold. */
export function assignedPeople({ schema, values, stored }: Write): Assignment[] {
  return schema.properties.flatMap((def) => {
    if (def.type !== "person" || !(def.id in values)) return [];
    const held = new Set(peopleOf(stored[def.id]));
    const userIds = peopleOf(values[def.id]).filter((id) => !held.has(id));
    return userIds.length === 0 ? [] : [{ propertyId: def.id, userIds }];
  });
}

/** A newly named person must be a member now; ids the row already holds stay, whoever has left since. */
export async function assertRowPeople(s: Scoped, write: Write): Promise<Assignment[]> {
  const assigned = assignedPeople(write);
  const named = [...new Set(assigned.flatMap((a) => a.userIds))];
  if (named.length === 0) return assigned;
  const members = await filterMemberIds(s.tx, s.workspaceId, named);
  if (members.length !== named.length) {
    throw new AppError("VALIDATION_FAILED", "Not a member of this workspace", { reason: "INVALID_VALUE" });
  }
  return assigned;
}

type PeopleCheck = {
  s: Scoped;
  ctx: ServiceCtx;
  actorId: UserId;
  rowId: RowId;
  write: Write;
  /** Imports, templates and silent writes notify nobody. */
  quiet: boolean;
};

/** Inside the write's transaction: checks the people named, and tells those just added (not the writer) once. */
export async function checkRowPeople(jobs: WriteDeps["jobs"], { s, ctx, actorId, rowId, write, quiet }: PeopleCheck): Promise<void> {
  const assigned = await assertRowPeople(s, write);
  if (quiet) return;
  for (const { propertyId, userIds } of assigned) {
    const others = userIds.filter((id) => id !== actorId);
    if (others.length === 0) continue;
    await jobs.enqueue(s.tx, "notify-assigned", {
      v: 1,
      workspaceId: ctx.workspaceId,
      rowId: PageId.parse(rowId),
      propertyId,
      userIds: others,
      actorId,
      mutationKey: ctx.clientMutationId.slice(0, 200),
    });
  }
}
