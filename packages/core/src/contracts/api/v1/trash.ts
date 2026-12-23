import { z } from "zod";
import { PageId, TeamId, UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";

const ITEM_EXAMPLE = {
  id: "01950000-0000-7000-8000-000000000030",
  title: "Old plan",
  teamId: "01950000-0000-7000-8000-000000000020",
  trashedAt: "2026-12-09T11:00:00.000Z",
  trashedBy: "01950000-0000-7000-8000-000000000001",
  parentTitle: null,
};

const DATABASE_EXAMPLE = {
  ...ITEM_EXAMPLE,
  id: "01950000-0000-7000-8000-000000000031",
  title: "Old tasks",
  isDatabase: true,
};

export const TrashItem = z
  .object({
    id: PageId,
    title: z.string(),
    teamId: TeamId,
    trashedAt: Instant,
    trashedBy: UserId.nullable(),
    parentTitle: z.string().nullable(),
    isDatabase: z.boolean().optional().meta({ description: "True for a database; absent otherwise" }),
  })
  .meta({ id: "TrashItem", description: "A trashed page group root as listed in the trash", examples: [ITEM_EXAMPLE, DATABASE_EXAMPLE] });
export type TrashItem = z.infer<typeof TrashItem>;

export const TrashList = z
  .object({ items: z.array(TrashItem), nextCursor: z.string().nullable() })
  .meta({ id: "TrashList", description: "One page of the trash, newest first", examples: [{ items: [ITEM_EXAMPLE, DATABASE_EXAMPLE], nextCursor: null }] });
export type TrashList = z.infer<typeof TrashList>;
