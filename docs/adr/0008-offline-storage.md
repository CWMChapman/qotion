# 0008: Offline storage — per-user IndexedDB cache, outbox, y-indexeddb docs and wipe rules

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** client storage `tn:v1:*` (IndexedDB DB names, store shapes, `localStorage` keys)

## Context

- The original design notes "Basic offline use (decided, v1)": v1 must survive a bad connection — the app
  opens offline (service worker shell), recently opened pages/databases are readable offline (IndexedDB),
  page bodies are editable offline (`y-indexeddb` + Yjs merge on reconnect), property edits queue in an
  outbox and replay once with last-writer-wins per field, plus an offline indicator. Search beyond cached
  pages, never-opened pages, uploads, invites and settings need a connection.
- Offline and client storage are **keyed by user id** —
  IndexedDB DB `tn:v1:<userId>`, y-indexeddb doc names `tn:v1:<userId>:<pageId>`, outbox items carry
  `userId`; wipe that namespace on sign-out, on `ACCOUNT_MISMATCH` without a match, and on revoked
  access. All `/api/**` responses send `Cache-Control: no-store`; the SW never caches `/api/**`,
  `/collab`, `/ws` or file responses.
- `/u/:n` selects a device session by index and `X-TN-User` pins it;
  `400 ACCOUNT_REQUIRED`, `401 ACCOUNT_NOT_SIGNED_IN`, `409 ACCOUNT_MISMATCH` (ADR-0007). Two tabs on two
  accounts in one browser must never share cached rows — hence per-user storage rather than per-index.
- Row writes are field-level LWW; `If-Match` is optional and the response carries
  `overwrote[]`. Outbox replay of property edits always lands, with a warning when `overwrote` is
  non-empty.
- `/ws` `reset { reason }` with `reason ∈ {epoch, too_far, access_changed, server}` and member
  removal → `reset{access_changed}` + close 4403; a non-member's `GET /api/v1/workspaces/:workspaceId`
  returns `404 NOT_FOUND`.
- A5: the offline cache has no size cap or TTL in v1 beyond "opened pages". A13: `reset{access_changed}`
  is also sent when a team's visibility narrows, and the workspace probe then returns 200.

## Decision

### 1. Storage is per user, versioned by name prefix

- DB name `tn:v1:<userId>` (`userDbName`); doc name `tn:v1:<userId>:<pageId>` (`docName`).
- `tn:v1:` is the **version prefix**: a stored-shape change that cannot be upgraded in place gets a new
  prefix (`tn:v2:`); a parse failure discards the entry and the next online read refills it.
- One `UserDb` per user, opened with `openUserDb(userId)`; DB version `1`, stores below. Every opened
  resource (flusher, persistences, `UserDb`) is registered via `registerUserResource(userId, close)` so a
  wipe can close it before deleting.
- Account list for offline boot: `localStorage["tn:v1:accounts"] = [{ index, userId, name }]` (no
  emails, no tokens), refreshed on every successful account-list call. Recents:
  `localStorage["tn:v1:recents:<userId>"]`.

| `tn:v1:<userId>` store | Key | Value (Zod-parsed on read) |
|---|---|---|
| `responses` | canonical GET key `"<path>?<sorted query>"` | `{ v: 1, body: unknown, storedAt: iso, workspaceId: string \| null }` — `workspaceId` = the `/workspaces/<id>` path segment, `null` for `/me`, `/me/prefs`, `/workspaces` |
| `outbox` | auto-increment `seq` | `{ v: 1, userId, workspaceId, accountIndex, clientMutationId, kind, method: "PATCH", path, body, baseVersion: number \| null, createdAt }` |
| `docs` | `pageId` | `{ v: 1, docName, workspaceId, pending: boolean, updatedAt }` |
| `failed` | `clientMutationId` | `{ v: 1, workspaceId, kind, path, code, at }` |

- `baseVersion` is the row `version` the edit was made against; it is sent as `If-Match` on replay so the
  server can compute `overwrote`. `kind` is the row-patch kind
  (`database.patchRow`).

### 2. Service worker: app shell only, hand-written

- `app/sw/sw.ts` (module SW) + `apps/web/vite/sw-plugin.ts`. The build emits `dist/sw.js` with injected
  `__TN_PRECACHE` (built asset URLs + `/index.html`) and `__TN_BUILD_ID__`. Dev serves `/sw.js` through
  `server.transformRequest` with `Service-Worker-Allowed: /` for local development only.
- Only `response.ok && response.type === "basic"` is cached. Activate deletes caches not named
  `tn-shell-<BUILD_ID>`.

| Request | Rule (`classify(url, method, mode)`) | Strategy |
|---|---|---|
| non-GET, cross-origin | `bypass` | network only |
| `/api/**`, `/collab`, `/ws`, `/mcp`, `/oauth2/**`, `/.well-known/**`, `/sw.js` | `bypass` | network only, never cached |
| `mode === "navigate"` | `navigation` | network-first; offline → cached **`/index.html`** (never `/`, which may redirect) |
| `/assets/**` (hashed) | `static-immutable` | cache-first |
| `/src/**`, `/@vite/**`, `/@id/**`, `/@fs/**`, `/node_modules/**`, `/favicon*`, fonts | `static` | network-first, cache fallback (dev only in practice) |
| anything else | `bypass` | network only |

### 3. Reads: allowlisted GETs cached, with queued edits overlaid

- The client read-cache hook writes every successful allowlisted GET to `responses`
  (`ReadCache.put({userId, path}, value)`, signature unchanged); `workspaceId` is derived from the
  path (`workspaceIdOfPath`), never passed in.
- On a network failure (`TypeError` from fetch or `navigator.onLine === false`) a GET returns the cached
  body passed through `overlayPending(key, body, outboxItemsFor(userId))`; with no cached entry the
  client throws `OfflineError(OFFLINE_NOT_CACHED)` → the view shows "This page needs a connection".
- An allowlisted GET returning `403`/`404` calls `ReadCache.drop({userId, path})`; it never serves stale
  access.

**Allowlist (real routes):**

| Cached | Not cached |
|---|---|
| `/api/v1/me`, `/api/v1/me/prefs`, `/api/v1/workspaces` | search, trash, files, activity, `/accounts`, `/meta`, auth, tokens, grants, invites |
| `/api/v1/workspaces/:workspaceId` (teams inside `WorkspaceDetail`) | |
| `/api/v1/workspaces/:workspaceId/pages/tree`, `…/pages/:pageId` | |
| `/api/v1/workspaces/:workspaceId/collections/:id` (the `CollectionBundle`, incl. `?viewId=`; views inside) | |
| `/api/v1/workspaces/:workspaceId/collections/:id/rows*` (cursor pages, `?ids=`) | |

- `:workspaceId` is the id segment in every plan; there is no slug fallback, and there are no
  `rows/:id`, `views/:id` or `collections/:id/views` GET routes.
- **Overlay:** only `…/collections/:id/rows*` bodies (`{rows, nextCursor, truncated}`) are touched. Each
  queued row-patch item of the same workspace whose path ends `/rows/<rowId>` merges its `body.props`
  into the matching `rows[]` entry (FIFO, last wins); `version` and the read-only `title` mirror are left
  as is. Every other key/body shape passes through unchanged.

### 4. Outbox: only row property patches, FIFO, one flusher

- Only `isRowPatchOp(op)` (kind `database.patchRow`, method `PATCH`, path
  `/api/v1/workspaces/:workspaceId/rows/:id`) is queued offline. Any other `mutate` while offline throws
  `OfflineError(OFFLINE_UNSUPPORTED)` and the store rolls back as for an HTTP error.
- A queued row patch resolves `{ status: "queued", clientMutationId }` (`QueuedOffline`) **before** schema
  parsing; the store keeps the optimistic value and `pending[clientMutationId]`, adopts no `version`,
  shows no notice and does not roll back. The `row.updated` echo with the same `clientMutationId` drops
  `pending`.
- Replay is FIFO per user, one flusher at a time (`navigator.locks.request("tn:v1:outbox:<userId>")`, with
  an in-tab mutex fallback); it registers with `registerUserResource` so a wipe can stop it. Replay sends
  `If-Match: <baseVersion>` when non-null.

| Response | Action |
|---|---|
| 2xx (incl. idempotent replay) | remove; `overwrote.length > 0` → `noteOverwrote()` ("An offline edit replaced a newer change") |
| 409 `ACCOUNT_MISMATCH` | client re-resolves the index, retry once; no match → keep, stop, wipe rule applies |
| 401 `ACCOUNT_NOT_SIGNED_IN` | stop; wipe rule applies |
| 400/403/404/409 other | remove, `addFailed({code})` → listed under "Couldn't sync" |
| 5xx / network error | keep, stop; retry with backoff 1 s → 30 s, and on `online` / socket open |

### 5. Wipe triggers and signals

| Trigger | Detected in | Wipe |
|---|---|---|
| sign-out of account A | account sign-out action | `wipeUser(A)` |
| `409 ACCOUNT_MISMATCH` with no matching account | `onAccountLost(userId)` handler | `wipeUser(userId)` |
| `401 ACCOUNT_NOT_SIGNED_IN` | `client.ts` | `wipeUser(pinnedUserId)` |
| `/ws` `reset{reason:"access_changed"}` → probe `GET /api/v1/workspaces/:workspaceId` → `404 NOT_FOUND` **and** `responses` held a 200 for that key before the probe | `revocation.ts` / `socket.onReset` | `wipeWorkspace(userId, workspaceId)` |
| boot while online: same probe for each workspace with cached entries | `revocation.ts` from `main.tsx` | `wipeWorkspace(userId, workspaceId)` |
| any allowlisted GET → 403/404 | `client.ts` | delete that `responses` key only |

- **Probe order:** read `hadCached` first (the client drops a key on 404), then probe network-only, then
  wipe when `hadCached && 404`. A network error or a cache-served answer never wipes.
- `wipeUser(userId)`: (1) `closeUserResources(userId)` — stop the flusher, destroy persistences, close
  the `UserDb`; (2) delete `tn:v1:<userId>`, every DB in the `docs` registry and every
  `indexedDB.databases()` name starting `tn:v1:<userId>:`; (3) remove `tn:v1:recents:<userId>` and the
  user's `tn:v1:accounts` entry.
- `wipeWorkspace(userId, workspaceId)`: delete that workspace's rows in `responses`/`outbox`/
  `failed`/`docs` and the y-indexeddb DBs of its docs. Other workspaces' pending edits survive — a
  whole-user wipe on revocation would silently drop unrelated offline edits.
- **Blocked delete:** `deleteDatabase` `onblocked` waits ≤ 2 s (injected timer) for `onsuccess`, then logs
  an error with the DB name and continues; the name is retried on the next boot from a
  `tn:v1:pending-wipe` `localStorage` list. Wipe therefore completes while the app still holds open
  IndexedDB handles.

### 6. Bodies: `y-indexeddb`, pending sync after the editor closes

- `attachOfflinePersistence(ydoc, { userId, workspaceId, pageId })` adds `IndexeddbPersistence(docName)`,
  registers `docs[pageId]`, registers its `destroy` with `registerUserResource`, and marks `pending`
  while the provider has `unsyncedChanges > 0`.
- On reconnect or boot, `pending-sync.ts` opens a headless `HocuspocusProvider` per pending doc (same
  connection params, incl. `editorSchemaVersion`), waits for `synced` and `unsyncedChanges === 0`, clears
  `pending`, then destroys it.
- Offline with no stored doc state → `NeedsConnection`, never an empty editable doc (avoids conflicting
  initial content).

## Consequences

- **Easier:** the app opens and shows opened pages/views offline; edits survive a closed tab; queued
  property edits replay once and always land (LWW) with an explicit overwrite notice; two accounts in one
  browser are isolated by user id; revocation removes only the affected workspace.
- **Harder / gaps (A5):** no size cap or TTL in v1 beyond "opened pages" — a heavy user grows their
  cache without bound until a later release adds eviction. Search offline covers cached titles + text
  props only, with the note "Offline — showing pages opened on this device".
- **Known gap (A13):** a team-visibility narrowing also sends `reset{access_changed}`, but the workspace
  probe returns 200 (the user is still a workspace member), so cached pages of a now-private team stay
  readable offline until they are refetched or the entry is dropped by a 403/404 GET. Narrowing to
  per-team offline authorization would need a page-level probe (new contract) in a later release.
- **Known gap:** revocation wipes the revoked workspace's entries only, a narrowing of the original
  "wipe that namespace" rule; sign-out and `ACCOUNT_MISMATCH` still wipe everything.
- **Migration:** none for stored data (client-only). A stored-shape change that cannot be upgraded in
  place bumps the `tn:v1:` prefix; old DBs are then never read and are removed by the wipe rules.
- **Enforced by:** `common/offline/*.test.ts` (`fake-indexeddb`) for DB names, stores, registry close,
  overlay, outbox replay outcomes, wipe/blocked-delete; store tests for the queued branch; CUJ-8 on a
  production web build for the shell, read cache and replay.

## Alternatives considered

- **Workbox / `vite-plugin-pwa`:** a large dependency tree and dev-mode friction under Vite middleware
  mode, for ~60 lines of routing rules; rejected (a SW build plugin was considered and dropped).
- **A single shared IndexedDB keyed by account index:** signing out account 0 shifts indexes, so a shared
  DB would hand cached rows to the wrong user.
- **`localStorage` for the read cache and outbox:** synchronous, ~5 MB, string-only, no indexes or
  transactions; cannot hold row bodies, cursors or the outbox FIFO safely.
- **Whole-user wipe on revocation:** silently drops unrelated offline edits in other workspaces; the
  workspace-scoped wipe keeps them.
- **Background Sync API:** out of scope for v1; the flusher runs in the page and on `online`.
