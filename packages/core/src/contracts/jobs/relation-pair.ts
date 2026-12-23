import { z } from "zod";
import { PropertyId, UserId, WorkspaceId } from "../ids.ts";

export const RelationPairV1 = z
  .object({
    v: z.literal(1),
    workspaceId: WorkspaceId,
    propertyId: PropertyId,
    pairPropertyId: PropertyId,
    mode: z.enum(["create", "remove"]),
    actorId: UserId,
  })
  .meta({
    id: "RelationPairV1",
    description: "Job relation-pair: create (and backfill) or remove the reverse property of a two-way relation",
    examples: [
      {
        v: 1,
        workspaceId: "01950000-0000-7000-8000-000000000010",
        propertyId: "01950000-0000-7000-8000-000000000070",
        pairPropertyId: "01950000-0000-7000-8000-000000000071",
        mode: "create",
        actorId: "01950000-0000-7000-8000-000000000001",
      },
    ],
  });
export type RelationPairV1 = z.infer<typeof RelationPairV1>;

export const parseRelationPairV1 = (raw: unknown): RelationPairV1 => RelationPairV1.parse(raw);
