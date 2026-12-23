# 0012: Workspace and teamspace deletion, in-app invitations

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** maintainers
- **Supersedes:** none
- **Affects contracts:** DB schema, REST, jobs, activity diffs

## Context

Four gaps to close at once:

- owners cannot delete a shared workspace, so a tenant's data lives forever;
- an admin or teamspace owner cannot delete a teamspace (only rename it);
- invitees only see invitations through the email link, not in the app;
- nothing tells the inviter whether an invitation was accepted or declined.

All four touch the `workspaces` module and its deletion/authorization paths. A workspace delete must end access at once while leaving a restore window for operators; a teamspace delete must not silently widen who can read pages; and invite actions must be authorized by the invited verified email, never by an id alone.

## Decision

**1. Workspace delete is a soft delete, purged after 30 days.**

- `DELETE /api/v1/workspaces/:workspaceId` with `{ confirmName }`; owner only, `personal` forbidden, name mismatch is `400`.
- One `withWrite` transaction, in this order: mark `deleted_at`/`deleted_by` (`NOT_FOUND` when already deleted), revoke every not-yet-accepted invitation, read member ids then delete members (team rows cascade) and team join requests, revoke all MCP grants and API tokens. The order closes the invite-accept race: the invitation update waits for an in-flight accept's row lock and re-checks `accepted_at`.
- After commit, `emitAccessChanged` for every former member closes `/ws` and collab sockets.
- Reads add `workspaces.deleted_at IS NULL` in `membership()`, `listForUser()`, `getWorkspaceRow()` and `grants/repo.ts` `memberSince()`. Invite preview, accept and invite email read the workspace with `findLiveById`, so an invite link to a deleted workspace answers `INVITE_INVALID` and never returns its name or icon.
- A retry is `404`: the caller is no longer a member, so `op` rejects before `withWrite`.

**2. Purge is a daily sweep with per-module purgers.**

- Job `purge-workspaces` (`15 4 * * *`, `{ v: 1 }`), at most 20 workspaces per run, one workspace at a time, each module step in its own transaction, each step safe to re-run.
- Selection: `listWorkspacesDueForPurge(orm, { before: now - 30 days, limit })`.
- Order (FK `restrict` forces it): notifications (notifications, prefs, watches, digests) → comments (mentions, comments, threads) → content (favorites, external refs, then ALL pages in one `DELETE`; NO ACTION FKs are checked at statement end) → files (delete every blob key, then rows) → platform (activity, counters) → the workspace row (members, teams, invitations, grants, tokens cascade).
- A failed workspace is logged and skipped; the next run retries it.

**3. Teamspace delete is atomic; "trash" never widens the audience.**

- `DELETE /api/v1/workspaces/:workspaceId/teams/:teamId` with `{ pages: "move", targetTeamId }` or `{ pages: "trash" }`; `team.manage`; default and personal teams are `403`.
- One `withWrite` transaction: lock the source team, resolve the target (`move`: lock the target, must be a team, not the source, actor must `team.read` it else `404`; `trash`: the actor's personal team), run registered `onTeamDeleting` handlers in order, then delete the team row.
- Content handler: lock the tree; `trash` trashes each live root's subtree as its own group; `move` appends each formerly-live root to the target team; then one `UPDATE pages SET team_id = target WHERE team_id = source` (live, trashed, rows, templates). It returns every affected page id.
- Notifications handler: delete the team's notices (`page_id IS NULL`).
- After commit: `emitTeamDeleted(ids)` (content maps it to `emitPagesAccessChanged`; collab re-checks) and `emitAccessChanged` for every workspace member.

**4. In-app invites authorize by verified email, never by id alone.**

- `GET /api/v1/me/invitations`, `POST /api/v1/me/invitations/:id/accept`, `POST /api/v1/me/invitations/:id/decline`, `POST /api/v1/invitations/decline` — all `selfOp`.
- The signed-in user must have `emailVerified` and `lower(trim(email))` equal to the invitation's stored email; otherwise `INVITE_EMAIL_MISMATCH`. Unknown ids and link-only rows are `INVITE_INVALID`; a link-only decline is `FORBIDDEN`.
- Accept by id and by token share one pipeline (`acceptFound`): lock, inviter-still-member check, consume, insert member, personal team, invited teams.
- Decline: lock, non-pending answers the existing `INVITE_EXPIRED`/`INVITE_USED`/`INVITE_REVOKED`, then set `declined_at`, `declined_by` and `revoked_at`. `InvitationStatus` is unchanged: a declined invitation reads as `revoked`.

## Consequences

- New nullable columns (`workspaces.deleted_at/deleted_by`, `invitations.declined_at/declined_by`) are additive; migration `0001_deletion_invites` runs forward-only.
- The purge job deletes blobs; the 30-day window is longer than the blob-GC grace period and the restore window operators need.
- Old clients are unaffected: new routes and optional output fields (`TeamListItem.isDefault`) only.
- New activity diffs `workspace.deleted`, `team.deleted`, `invitation.declined` are versioned v1 and fixture-tested.
- Enforced by the service tests (`manage/delete`, `compose-deletion`, `teams/delete`, `invitations/inbox`) and the OpenAPI snapshot.

## Alternatives considered

- Hard delete on request: no restore window, and a mistake is unrecoverable; rejected.
- A per-module `CASCADE` from `workspaces`: blobs would orphan and history would vanish without a tombstone; rejected by the module rules.
- Teamspace delete by moving pages to the default team only: would surprise owners of the deleted team; the explicit move-or-trash choice is kept.
- Invite accept/decline by id without the email check: any signed-in user holding a leaked id could join; rejected.
