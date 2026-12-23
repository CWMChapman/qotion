import {
  NotificationPayload,
  type NotificationId,
  type NotificationItem,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import type { NotificationRow } from "./repo.ts";

// An invite notice tells the inviter what the invitee did. The invitee may be a non-member, so their name and email
// come from the identity directory by id, never through `resolveActor` (ADR 0013).

export type InvitePayload = Extract<NotificationPayload, { type: "invite_accepted" | "invite_declined" }>;

export function isInvitePayload(payload: NotificationPayload): payload is InvitePayload {
  return payload.type === "invite_accepted" || payload.type === "invite_declined";
}

export interface InviteRenderDeps {
  getWorkspaceRow: (db: Pick<Db, "orm">, workspaceId: WorkspaceId) => Promise<{ slug: string } | null>;
  listMemberIds: (db: Pick<Db, "orm">, workspaceId: WorkspaceId) => Promise<UserId[]>;
  getUsersByIds: (
    db: Pick<Db, "orm">,
    ids: readonly UserId[],
  ) => Promise<{ id: UserId; name: string; email: string }[]>;
}

function invitePayloadOf(row: NotificationRow): InvitePayload | null {
  if (row.pageId !== null) return null;
  const parsed = NotificationPayload.safeParse(row.payload);
  return parsed.success && isInvitePayload(parsed.data) ? parsed.data : null;
}

export function isInviteRow(row: NotificationRow): boolean {
  return invitePayloadOf(row) !== null;
}

/** Invite rows of the recipient (the inviter), shown only while they still belong to the workspace. */
export async function renderInviteRows(
  db: Pick<Db, "orm">,
  deps: InviteRenderDeps,
  opts: { workspaceId: WorkspaceId; userId: UserId; rows: readonly NotificationRow[] },
): Promise<Map<NotificationId, NotificationItem>> {
  const out = new Map<NotificationId, NotificationItem>();
  const found = opts.rows.flatMap((row) => {
    const payload = invitePayloadOf(row);
    return payload === null ? [] : [{ row, payload }];
  });
  if (found.length === 0) return out;

  const wsRow = await deps.getWorkspaceRow(db, opts.workspaceId);
  if (wsRow === null) return out;
  const members = new Set(await deps.listMemberIds(db, opts.workspaceId));
  if (!members.has(opts.userId)) return out;

  const actorIds = [...new Set(found.map((f) => f.payload.actorId))];
  const users = new Map((await deps.getUsersByIds(db, actorIds)).map((u) => [u.id, u]));
  for (const { row, payload } of found) {
    const invitee = users.get(payload.actorId);
    out.set(row.id, {
      id: row.id,
      type: payload.type,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt === null ? null : row.readAt.toISOString(),
      workspaceSlug: wsRow.slug,
      actor: null,
      page: null,
      team: null,
      blockId: null,
      threadId: null,
      commentId: null,
      excerpt: null,
      statusChange: null,
      invite: { name: (invitee?.name ?? "@unknown").slice(0, 200), email: (invitee?.email ?? "").slice(0, 320) },
    });
  }
  return out;
}
