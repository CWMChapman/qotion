import { z } from "zod";
import { UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";

const USER_ID = "01950000-0000-7000-8000-000000000001";
export const ACTIVITY_PAGE_LIMIT = 100;

// Readers (web) render any other `kind` as "Unknown": the server may add kinds in a later release.
export const ActivityActor = z
  .object({
    kind: z.enum(["user", "agent", "system"]),
    userId: UserId.nullable(),
    name: z.string().nullable(),
    clientName: z.string().nullable(),
  })
  .meta({
    id: "ActivityActor",
    description: "Who acted: a user, an agent acting for a user (`clientName` is the connected client), or the system",
    examples: [{ kind: "agent", userId: USER_ID, name: "Ada", clientName: "Claude" }],
  });
export type ActivityActor = z.infer<typeof ActivityActor>;

export const ActivityItem = z
  .object({
    seq: z.number().int().min(0),
    at: Instant,
    verb: z.string(),
    actor: ActivityActor,
    changed: z.array(z.string()).optional().meta({ description: "Changed field or property names for update events, when available" }),
    quote: z.string().max(500).optional().meta({ description: "For `comment.created` on a text range or a block: the commented page text (plain, untrusted)" }),
  })
  .meta({
    id: "ActivityItem",
    description: "One activity entry of a page; `verb` is open-ended (for example `page.updated`)",
    examples: [
      { seq: 42, at: "2026-12-09T10:00:00.000Z", verb: "page.updated", actor: { kind: "system", userId: null, name: null, clientName: null } },
    ],
  });
export type ActivityItem = z.infer<typeof ActivityItem>;

export const PageActivity = z
  .object({ items: z.array(ActivityItem), nextBefore: z.number().int().min(0).nullable() })
  .meta({
    id: "PageActivity",
    description: "A page of a page's activity, newest first; pass `nextBefore` as `before` for the next page",
    examples: [{ items: [], nextBefore: null }],
  });
export type PageActivity = z.infer<typeof PageActivity>;

export const PageActivityQuery = z
  .object({
    before: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(ACTIVITY_PAGE_LIMIT).optional(),
  })
  .meta({
    id: "PageActivityQuery",
    description: "Query of the page activity list: `before` sequence number and page size (1 to 100, default 50)",
    examples: [{ before: 100, limit: 50 }],
  });
export type PageActivityQuery = z.infer<typeof PageActivityQuery>;
