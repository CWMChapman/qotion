# 0013: Opt-in invite notices, editing MCP connections, derived idempotency ids

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** maintainers
- **Supersedes:** none
- **Affects contracts:** DB schema, JSONB `notification-payload`, REST, MCP

## Context

Three TODO gaps share the same shape: a stored or wire shape that an older client must not choke on, and a
mutation that must stay idempotent across retries.

- Inviters want to know when an invitation was accepted or declined, but the web parses the inbox with the strict
  `NotificationType` enum: a new type in a list makes an old bundle reject the whole list.
- An MCP connection's workspaces were fixed at consent time; changing them meant revoking and re-consenting, which
  also lost the 90-day consent clock and the client's tokens.
- A retried `create_pages` batch wrote every page again, because MCP minted a fresh mutation id per write.

## Decision

**5. Invite notices are opt-in on the wire.**

- Stored payload gains `invite_accepted` / `invite_declined` (`{ v: 1, type, invitationId, actorId }`, the invitee);
  `notifications_type_chk` gains both values.
- `GET /api/v1/notifications` and `GET /api/v1/notifications/:id` take `inviteNotices=true`; without it invite rows
  are left out of `items` and `getById` answers `404`, so an old bundle never sees the new enum values.
- `unreadCount` always counts invite rows (it is also pushed over `/ws`): an old bundle's badge can exceed its list
  until "mark all read". Accepted.
- New web parses with `NotificationListRead` / `NotificationItemRead`, whose `type` is
  `NotificationType.catch("unknown")`, so a later type degrades to "Unsupported notification" instead of failing
  the list.
- The notice is shown only while the inviter is still a workspace member; the invitee's name and email come from
  `getUsersByIds` by id (the invitee may be a non-member, so `resolveActor` is not used). Push yes, email no,
  digest line `"<name> accepted|declined your invitation"`.
- Fan-out runs from `notify-activity` on `invitation.accepted` / `invitation.declined` through the optional
  `getInvitationInviter` port; `dedupeKey` is `invite:<activityId>`, `pageId` and `teamId` are null.

**6. Editing a connection keeps the consent id.**

- `PUT /api/v1/me/mcp-grants/:consentId` with `{ workspaceIds }` (1 to 20); first-party cookie session only
  (`selfOp`), acting on the signed-in user's own consents.
- Every requested workspace passes the same check as at consent time (`assertGrantAccess`: member and
  `workspace.manage_grants`); removal needs no check.
- `mcp_grants.consented_at` is stamped by a new consent and preserved on every row by an edit, so the 90-day cap
  keeps counting from the original consent (`coalesce(consented_at, created_at)` in `activeConsentId`,
  `listActiveForUser` and the new `consentEffectiveSince`). A consent past the cap answers `404`.
- Rows are locked `FOR UPDATE`; removed workspaces are revoked, a revoked workspace the user re-adds is revived
  with `created_at = now` (so the `>= memberSince` check holds), the rest are inserted. Tokens keep working; every
  tool call re-reads grants, so a removal applies on the next call.

**7. Idempotency by derived mutation id.**

- `deriveMutationId({ userId, clientId, key, step })` is a UUID-shaped sha256 of
  `${userId}\0${clientId}\0${key}\0${step}`, `step` = `create` | `look` | `content`.
- `create_pages` takes an optional `idempotency_key` per page (1 to 200 characters, unique within the call;
  duplicates are `VALIDATION_FAILED` before any write). With a key, the page create, the look (icon/cover) patch and
  the body write each use their derived id; without one, MCP mints a fresh id as before.
- `withWrite` already replays by `(workspace, actor, clientMutationId)`, so a retry returns the existing page, a
  concurrent retry loses on the unique index and replays, and a key reused for another verb is
  `IDEMPOTENCY_CONFLICT`. A replayed body write is a no-op, so user edits made between retries survive.
- Known gap: images and covers are downloaded again on a retry (unreferenced files are removed by `file-gc`).

## Consequences

- Additive DB changes (`notifications_type_chk` values, `mcp_grants.consented_at`) via `0002_invite_notices_grants`;
  the new payload variant is fixture-tested and older payloads still parse.
- Old web bundles and old agents are unaffected; only clients that ask for invite notices see them.
- The badge/list mismatch for old bundles is accepted and self-heals on "mark all read".
- Enforced by `invite-notices`, `grants/update` and `mcp/tools/idempotency` tests, the notification-payload fixture
  and the OpenAPI / MCP tool snapshots.

## Alternatives considered

- A new `NotificationType` value without opt-in: breaks every old bundle's inbox list. Rejected.
- A separate invite-notice list endpoint: a second inbox to poll, a second unread count and a second renderer.
  Rejected.
- Revoke-and-reconsent for editing a connection: loses tokens and restarts the 90-day cap. Rejected.
- Server-minted deterministic ids from page content: content changes between retries would change the id and
  duplicate the page; the caller's key is the stable identity. Rejected.
