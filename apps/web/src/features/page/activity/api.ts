import { z } from "zod";
import { Instant, UserId, type PageId, type WorkspaceId } from "@tn/core/contracts";
import { api } from "../../../common/api/index.ts";

// Readers tolerate future actor kinds by falling back to "unknown" rather than failing parse.
const TolerantActorKind = z.enum(["user", "agent", "system", "unknown"]).catch("unknown");

export const PageActivityActorSchema = z.object({
  kind: TolerantActorKind,
  userId: UserId.nullable(),
  name: z.string().nullable(),
  clientName: z.string().nullable(),
});
export type PageActivityActor = z.infer<typeof PageActivityActorSchema>;

export const PageActivityItemSchema = z.object({
  seq: z.number().int().min(0),
  at: Instant,
  verb: z.string(),
  actor: PageActivityActorSchema,
  changed: z.array(z.string()).optional(),
  quote: z.string().optional(),
});
export type PageActivityItem = z.infer<typeof PageActivityItemSchema>;

export const PageActivityResponseSchema = z.object({
  items: z.array(PageActivityItemSchema),
  nextBefore: z.number().int().min(0).nullable(),
});
export type PageActivityResponse = z.infer<typeof PageActivityResponseSchema>;

export interface ActivityContext {
  account: number;
  userId: UserId;
  workspaceId: WorkspaceId;
}

export interface ActivityListOptions {
  before?: number;
  limit?: number;
}

export interface ActivityApi {
  list(ctx: ActivityContext, pageId: PageId, opts?: ActivityListOptions): Promise<PageActivityResponse>;
}

function activityPath(workspaceId: WorkspaceId, pageId: PageId, opts?: ActivityListOptions): string {
  const base = `/api/v1/workspaces/${workspaceId}/pages/${pageId}/activity`;
  const params = new URLSearchParams();
  if (opts?.before !== undefined) params.set("before", String(opts.before));
  if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
  const qs = params.toString();
  return qs === "" ? base : `${base}?${qs}`;
}

export const activityApi: ActivityApi = {
  list: (ctx, pageId, opts) =>
    api().client.get(activityPath(ctx.workspaceId, pageId, opts), PageActivityResponseSchema, {
      account: ctx.account,
      userId: ctx.userId,
    }),
};
