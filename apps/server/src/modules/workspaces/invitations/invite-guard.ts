// One pending invitation per email, and none for people who are already members.
import type { InviteMode, InviteRole, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import type { Db } from "../../../db/client.ts";
import { scopedRead, type Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import { listMembers } from "../members/repo.ts";
import { invitations } from "../tables.ts";
import { listPending, revoke, type InvitationRow } from "./repo.ts";

/** A reused invite is mailed again at most this often, which keeps the 5-a-day recipient cap. */
const RESEND_COOLDOWN_MS = (24 * 60 * 60 * 1000) / 5;

type Users = (db: Db | WriteTx, ids: UserId[]) => Promise<{ email: string }[]>;

const normalise = (email: string): string => email.trim().toLowerCase();

export async function assertNotMember(
  input: { db: Db; getUsersByIds: Users },
  workspaceId: WorkspaceId,
  email: string,
): Promise<void> {
  const members = await listMembers(scopedRead(input.db.orm, workspaceId));
  const users = await input.getUsersByIds(input.db, members.map((m) => m.userId));
  if (users.some((u) => normalise(u.email) === email)) {
    throw new AppError("CONFLICT", "already a member", { reason: "ALREADY_MEMBER" });
  }
}

export type ReuseInput = {
  email: string;
  role: InviteRole;
  mode: InviteMode;
  teamIds: readonly TeamId[];
  invitedBy: UserId;
  now: Date;
  ttlMs: number;
};

/**
 * Returns the pending invite for this email with a fresh expiry when it grants exactly what is asked
 * by the same inviter. Any other pending invite for the email is revoked, so the new one replaces it.
 */
export async function reusePending(s: Scoped, input: ReuseInput): Promise<{ row: InvitationRow; resend: boolean } | null> {
  const pending = (await listPending(scopedRead(s.tx.orm, s.workspaceId), input.now)).filter((p) => p.row.email === input.email);
  const wanted = [...input.teamIds].sort().join();
  const match = pending.find(
    ({ row, teamIds }) =>
      row.role === input.role && row.mode === input.mode && row.invitedBy === input.invitedBy && [...teamIds].sort().join() === wanted,
  );
  for (const { row } of pending) {
    if (row !== match?.row) await revoke(s, row.id, input.now);
  }
  if (match === undefined) return null;
  const expiresAt = new Date(input.now.getTime() + input.ttlMs);
  await s.tx.orm
    .update(invitations)
    .set({ expiresAt })
    .where(and(eq(invitations.workspaceId, s.workspaceId), eq(invitations.id, match.row.id)));
  const lastIssued = match.row.expiresAt.getTime() - input.ttlMs;
  return { row: { ...match.row, expiresAt }, resend: input.now.getTime() - lastIssued >= RESEND_COOLDOWN_MS };
}

/** After a join, other pending invites for the same email are moot: mark them accepted. */
export async function settleSameEmail(
  s: Scoped,
  input: { getUsersByIds: Users; inviteEmail: string | null; userId: UserId; now: Date },
): Promise<void> {
  const [user] = await input.getUsersByIds(s.tx, [input.userId]);
  const emails = [input.inviteEmail, user === undefined ? null : normalise(user.email)].filter((e) => e !== null);
  if (emails.length === 0) return;
  await s.tx.orm
    .update(invitations)
    .set({ acceptedAt: input.now, acceptedBy: input.userId })
    .where(
      and(
        eq(invitations.workspaceId, s.workspaceId),
        inArray(invitations.email, emails),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, input.now),
      ),
    );
}
