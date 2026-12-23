import { z } from "zod";
import { PageId, PropertyId, UserId, WorkspaceId } from "../ids.ts";
import { MAX_PEOPLE_PER_VALUE } from "../stored/person-value.ts";

export const NotifyAssignedV1 = z
  .object({
    v: z.literal(1),
    workspaceId: WorkspaceId,
    rowId: PageId,
    propertyId: PropertyId,
    userIds: z.array(UserId).min(1).max(MAX_PEOPLE_PER_VALUE),
    actorId: UserId,
    /** The write that assigned them: one notification per person per write, however often the job runs. */
    mutationKey: z.string().min(1).max(200),
  })
  .meta({
    id: "NotifyAssignedV1",
    description: "Job notify-assigned: tell the people just added to a row's person property",
    examples: [
      {
        v: 1,
        workspaceId: "01950000-0000-7000-8000-000000000010",
        rowId: "01950000-0000-7000-8000-000000000030",
        propertyId: "01950000-0000-7000-8000-000000000070",
        userIds: ["01950000-0000-7000-8000-000000000001"],
        actorId: "01950000-0000-7000-8000-000000000002",
        mutationKey: "m-1",
      },
    ],
  });
export type NotifyAssignedV1 = z.infer<typeof NotifyAssignedV1>;

export const parseNotifyAssignedV1 = (raw: unknown): NotifyAssignedV1 => NotifyAssignedV1.parse(raw);
