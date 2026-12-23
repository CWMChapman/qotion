# 0007: Own History-API router and the frozen URL scheme (account and workspace in the URL)

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** REST (account headers, error codes), /ws (`?account=&user=`)

## Context

- The original design notes R6: URLs include the account and workspace, e.g. `/u/0/w/acme/p/<pageId>`,
  so two tabs can be on different accounts at once; the API takes the active session from the URL,
  never from "whichever account was used last". **This URL scheme is fixed in P0**, so links never
  change later.
- The URL table (`/sign-in?next=`, `/invite/:token`, `/oauth/consent`,
  `/u/:n/w/:slug`, `/u/:n/w/:slug/p/:pageId?v=&peek=`, `/u/:n/w/:slug/{search,trash,settings/:tab}`).
- `/u/:n` selects a device session by index and a user id pins it; missing pin →
  `400`, no session → `401`, different user → `409` + client re-resolve.
- One origin in dev, so no proxy and no router dependency is needed.
- Image and file blocks load `/api/v1/files/<id>` through `<img>` and plain links, which
  cannot send `X-TN-Account`/`X-TN-User`; under that rule they would get `400`.
- ADR-0003 holds the Better Auth and Origin/cookie rules this ADR's headers sit on.

## Decision

1. **Router:** our own ~150-line History-API router in `common/routing/` (`router.ts`, `Link.tsx`,
   `paths.ts`, `index.ts`). It matches `RouteEntry.pattern` in registry order; `app/routes.ts` builds
   the registry from `features/*/routes.ts`. No router dependency.
2. **Frozen URL table:**

| URL | View |
|---|---|
| `/sign-in?next=<relative>` | sign-in |
| `/invite/:token` | invitation accept |
| `/oauth/consent` | MCP consent |
| `/u/:n/w/:slug` | workspace home |
| `/u/:n/w/:slug/p/:pageId?v=:viewId&peek=:rowId` | page (a full-page database opens by its page id) |
| `/u/:n/w/:slug/{search,trash,settings/:tab}` | search / trash / settings |

3. **`next` is relative-only:** accept same-origin relative paths only (no scheme, no `//host`, no
   absolute URL); anything else is ignored.
4. **Account pinning:** `/u/:n` = device session index n. REST sends `X-TN-Account: n` **and**
   `X-TN-User: <userId>`; `/ws` and `/collab` send `?account=n&user=<id>`. `Auth.resolveSession(req,
   n, userId)` lists device sessions ordered by session `createdAt` and picks index n.
5. **Error codes (frozen):** missing `X-TN-Account` (or `?account=`) on `/api/v1` → `400
   ACCOUNT_REQUIRED` (never a default); no session at n → `401 ACCOUNT_NOT_SIGNED_IN`; session at n is
   a different user → `409 ACCOUNT_MISMATCH` (409, not 401, so the client re-resolves instead of
   signing out).
6. **Client re-resolve on `ACCOUNT_MISMATCH`:** list device sessions, find the pinned user's new
   index, rewrite the URL, retry once; not found → sign-in page for that account.
7. **Header-less GETs:** `GET /api/v1/files/:id` — and only that route — is allowed
   without `X-TN-Account`/`X-TN-User` when **any** device session's user can read the file. GET only;
   never a default account index elsewhere. Test: account 1 opens a page with an image.
8. **Initial subset:** the app ships `/`, `/u/:n/w/:slug` and `/u/:n/w/:slug/p/:pageId` on the fixture
   workspace (`/u/0/w/fixtures/...`); the table above is the contract and later features fill in the
   remaining entries without changing existing ones.
9. **Per-user client storage:** offline/IndexedDB keys are per user id (ADR-0008),
   so two accounts in one browser never share cached rows.

## Consequences

- Links never change later; adding a view = one `RouteEntry` in `features/<f>/routes.ts`, matched in
  registry order.
- Account pinning protects writes from shifting indexes after a sign-out; `409` lets the client fix the
  URL rather than drop the session.
- The header-less file GET is a single route and a single method; every other `/api/v1` route requires
  the pin, and the exception cannot be widened without a new ADR.
- Enforced by: `common/routing` unit tests (`matchPattern`, `navigate`, `withQuery`), `pageRoute` tests,
  and the account-pin tests (missing header → 400; two sessions; sign-out #0 → 409).

## Alternatives considered

- **react-router / TanStack Router:** a dependency for ~150 lines; the URL scheme is ours either way,
  and a major router upgrade would not be a stored-data owner change we need.
- **Hash routing (the prototype's `#/db/<viewId>`):** breaks deep links and server-side paths; the
  frozen scheme needs real paths.
- **Workspace id only in the URL (no account):** two tabs on two accounts would collide and writes
  could land in the wrong user's session.
- **Active workspace in a session cookie:** clashes with workspace-in-URL and two tabs on different
  workspaces (ADR-0001 findings).
