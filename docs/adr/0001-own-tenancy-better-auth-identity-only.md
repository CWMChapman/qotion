# 0001: We own tenancy; Better Auth handles identity, sessions and MCP OAuth only

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** DB schema (`identity` and `workspaces` modules), REST (`/api/v1/workspaces|teams|invitations`), MCP (workspace grant at consent)

## Context

The original design notes picked Better Auth and suggested its **organization plugin** (with teams
and invitations) for workspaces and teams (R4, R5), with the note "check that the organization and
MCP plugins fit our model before committing". `team-notes-coding` (ARCHITECTURE §3) already
assumed own tenancy tables. A research pass compared the two against the Better Auth docs
(unversioned docs, apparently 1.7.x stable; 1.8 in beta).

Requirements tested: workspace roles owner/admin/member/guest; teams with open/closed/private
visibility and team roles; a personal workspace created at sign-up; email invites accepted by the
matching Google account *or any account*; URLs carrying account and workspace (`/u/:n/w/:slug`) so
two tabs can be on different workspaces; v2 page-level sharing and guests inherited down the page
tree; MCP tokens granted per workspace at consent; agent attribution in `activity`; self-hosted
upgrades across many versions for 3–5 years; a possible future move away from Better Auth.

### Findings (research review, confidence ~85% for own tables)

| Requirement | Organization plugin | Own tables |
|---|---|---|
| Roles incl. guest | Workaround: custom role via `createAccessControl` | Fits |
| Team visibility, team roles | **Doesn't fit**: `team` / `teamMember` carry neither | Fits |
| Personal workspace at sign-up | Workaround: call create-org from a user-created hook | Fits (`identity.onUserCreated`) |
| Invite accepted by any account | **Doesn't fit**: acceptance requires a session whose email matches; no option to relax it found | Fits |
| Workspace in URL, two tabs | Workaround: active org is one field per session; ignore `setActive`, pass `organizationId` | Fits (`ctx.workspaceId` from URL) |
| v2 page sharing / guests down the tree | **Doesn't fit**: role → statement checks, no resource hierarchy | Fits (pure `can()` in `@tn/core/domain`) |
| MCP grant per workspace | Workaround via `consentReferenceId` + `customAccessTokenClaims` | Same mechanism, no plugin needed |
| Writes produce `activity` / `seq` / `/ws` events | **Doesn't fit**: plugin endpoints write outside `withWrite`; every change would need mirroring via `organizationHooks` | Fits |
| Swap away from Better Auth | Tenancy data in vendor-shaped tables behind vendor endpoints | Only the `Auth` port changes |

- **Schema churn in the plugin:** 1.3 removed `member.teamId` and required a new `teamMember`
  table; 1.7 adds `team.memberCount` and `teamMember.membershipKey`. A reported issue on
  1.7.0-rc.1 shows a missing new column passing the build and failing only at runtime.
- **Security churn:** CVE-2026-53514 (invitation acceptance) was fixed in 1.6.11 and adjusted in 1.6.14.
- Multiple roles are stored as a comma-separated string.
- **Cost:** own tenancy is estimated at ~1,200–1,800 lines incl. tests (4–6 dev-days). The plugin
  would save only ~1.5–2 days (org/member/invitation CRUD, token and expiry handling); team
  visibility, team roles, `can()`, any-account invites, the `/api/v1` wrappers and workspace
  scoping would be ours either way.
- **Identity churns regardless:** Better Auth **1.7 removed the `oidcProvider` plugin**. It is
  replaced by `@better-auth/oauth-provider` plus `@better-auth/mcp` (which requires `jwt()`);
  `oauthApplication` became `oauthClient` with a manual data migration; `withMcpAuth` /
  `getMcpSession` became `requireMcpAuth`. The original design notes still names the old plugin.

## Decision

1. **Better Auth (module `identity`) owns only:** core `user`, `session`, `account`,
   `verification`; the multi-session plugin; `@better-auth/oauth-provider` + `@better-auth/mcp`
   (+ `jwt()`) and their tables (`oauthClient`, `oauthAccessToken`, `oauthRefreshToken`,
   `oauthConsent`, `oauthClientAssertion`, `oauthResource`, `oauthClientResource`). Endpoints:
   `/api/auth/*`, `/oauth2/*`. **No organization plugin.**
2. **We own tenancy (module `workspaces`):** `workspaces`, `workspace_members`, `invitations`,
   `teams`, `team_members`, `api_tokens`, `mcp_grants`, and all `/api/v1/workspaces|teams|invitations`
   routes. Every change goes through `withWrite` (activity, `seq`, `/ws` event).
3. **Permissions:** workspace and team facts come from `workspaces`; the policy is the pure `can()`
   in `@tn/core/domain`. Page-level ACLs (v2) live in `content`.
4. **Personal workspace:** created by a `workspaces` handler registered on `identity.onUserCreated`.
5. **MCP workspace grant:** our `postLogin` page shows a workspace picker; the choice is stored in
   `mcp_grants(user_id, client_id, workspace_id)`; a grant id travels via `consentReferenceId` /
   `customAccessTokenClaims`; `requireMcpAuth` claims are re-checked against live membership on
   every tool call.
6. Better Auth's schema is generated into `identity/tables.ts` and applied by our drizzle-kit
   chain, never migrated at runtime; user ids come from our `newId` (`generateId`).

## Consequences

- We build and own invitation security: token entropy, hashed storage, expiry, proof of email
  ownership (Google-only login gives verified emails). Covered by focused service tests.
- No upstream fixes for tenancy code; in exchange no upstream schema changes to tenancy tables.
- Better Auth's footprint stays behind the `Auth` port; a future swap migrates only identity and
  OAuth tables.
- Better Auth majors (e.g. 1.7's OAuth-provider rename) still need their own PR and migration —
  covered by `team-notes-coding` §4.

### To recheck for MCP — not verified by the review

1. **Team roles and visibility absent from the plugin:** inferred from a summary and code
   samples; the plugin's Schema section did not render. Does not change this decision unless both
   turn out to exist, but confirm before citing it again.
2. **MCP grant mechanics without the organization plugin:** whether one consent can hold several
   references, how a resource server reads `consentReferenceId` on token verification (the
   `/oauth-provider/tokens` page was not read), and that `@better-auth/oauth-provider` works
   without the organization plugin (its examples use `session.activeOrganizationId`). If it does
   not, `mcp_grants` must be resolved from our own token claim only.

## Alternatives considered

- **Organization plugin for tenancy:** rejected; fails team visibility/roles, any-account invites,
  page-level sharing, and the `withWrite` activity/event path; vendor-shaped tenancy tables with a
  history of schema churn.
- **Hybrid (plugin tables for orgs/members/invites, ours for teams and ACLs):** rejected; splits
  ownership of one concept across two schemas and still bypasses `withWrite`.
