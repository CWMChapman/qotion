---
name: team-notes-coding
description: team-notes implementation rules for a long-lived codebase — modular monolith with a framework-free @tn/core (contracts + domain), module-owned tables, dependency injection and wrapped vendors, versioned stored data and public contracts (DB, JSONB, Yjs docs, REST, /ws, MCP, jobs), ids/dates/ordering rules, dependency policy, ADRs, CI fitness functions, size limits, Zod-everywhere TypeScript, route→service→repo writes, web store pattern, and the build/test/lint/smoke gate.
version: 0.2.0
triggers:
  - "team-notes"
  - "/team-notes-coding"
globs:
  - "apps/**"
  - "packages/**"
  - "scripts/**"
  - "docs/adr/**"
---

# team-notes coding

Rules for team-notes (pnpm TS monorepo: React 19 + Vite + BlockNote web, one Fastify server,
Postgres + Drizzle, pg-boss, MCP). Stack decisions: `docs/adr/`. Goal: code still easy
to change in 3–5 years, survives library swaps, keeps stored data readable.

**Companion: `docs/ARCHITECTURE.md`** — directory tree, module map, wiring example and the
data-evolution procedures. Read it before adding a module, table, stored format or public contract.

## 1. Scope & layering

- Load this at planning, implementation and review. In reviews cite the rule (`§5`).

## 2. Architecture

Modular monolith: one server process, modules as bounded contexts, one framework-free package.

| Unit | Holds | May import | Never imports |
|---|---|---|---|
| `@tn/core/contracts` | Every shape that crosses a process or persists (REST, `/ws`, MCP, jobs, stored JSONB, property values, doc schema + migrations, ids) and its parse-and-upgrade fns | `zod` | anything else |
| `@tn/core/domain` | Pure behaviour: view query engine, formula, dates, property compare/format/coerce, permission policy, fractional index | contracts, `zod` | React, Fastify, Drizzle, Node/DOM, vendor SDKs, `Date.now()` |
| `apps/web` | UI | `@tn/core/*` | `apps/server`, `drizzle-orm`, `pg`, `fastify`, Node built-ins |
| `modules/<m>/routes.ts`, `jobs.ts` | Inbound adapters | own module's files | `drizzle-orm`, own `tables.ts` |
| `mcp/`, `cli/` | Inbound adapters | modules' `index.ts` | repos, tables |
| `modules/<m>/service.ts` | Application logic | own repo, `deps`, leftward modules' `index.ts`, core | `fastify`, vendor SDKs, other modules' repos/tables |
| `modules/<m>/repo.ts` | Postgres access | own `tables.ts`, `drizzle-orm` | services, `infra`, Fastify |
| `infra/<port>/` | Vendor wrappers | its one vendor, core | modules |

- **Contracts vs domain test:** could changing it break a stored row or an old client? → contract (§5). Else domain.
- **`index.ts` is for importers outside the module/package only**; siblings import each other
  directly. Packages declare `exports` (`@tn/core/contracts`, `@tn/core/domain`) so deep imports fail.
  `index.ts` exports explicitly (no `export *`).
- **Wiring:** each module exports `createXService(deps)`; `app.ts` builds `deps` once
  (`db`, ports, `now()`, `newId()`, leftward services). Repos are plain functions taking
  `db | tx` first. No module-level singletons. Example: `docs/ARCHITECTURE.md` §2.
- **No dumping grounds:** no `utils/`, `helpers/`, `misc/`, `lib/` dirs or `*Utils.ts`. A helper
  lives where it is used; it moves to `common/ui` (web) on second use, or to `domain` if it is domain.
- **No shared in-process state** across requests (presence, MCP sessions, caches) unless it is
  rebuildable per instance; a second server must be able to start next to the first.

## 3. Modules: ownership & communication

- **Each table has one owning module** (`modules/<m>/tables.ts`); only its repo reads/writes it.
  A cross-module join for performance: the owner exports a named query fn via `index.ts`.
  `tables.ts` may import a leftward module's `tables.ts` for FK references only.
- **Order (imports point left only):** identity → workspaces → files → content →
  comments, search → notifications → importer. When a left module must trigger right-hand work,
  it exposes a hook and `app.ts` registers the right module's handler (e.g. `identity.onUserCreated`
  → `workspaces` creates the personal workspace). Map: `docs/ARCHITECTURE.md` §3.

| Need | Mechanism |
|---|---|
| Query, or command needing a result | Leftward service call |
| Durable reaction (notify, email, re-derive blocks, index, cross-module delete) | pg-boss job **enqueued inside the write tx** (outbox) |
| Live UI fan-out | `bus.publish` after commit → `/ws`. **Never** drive business logic from the bus (lossy) |

- Every FK states `ON DELETE` explicitly; no `CASCADE` across modules (blobs would orphan) — use a job.
- A module grows sub-areas (`content/rows/`) before it splits. A split or ownership move needs an ADR.

## 4. Vendors & dependencies

**Ports: one owner per vendor; ports expose our types** (`S3Client`, pg-boss `Job`, Better Auth
`Session` never leak past `infra/`).

| Port | Owner | Implementations |
|---|---|---|
| `BlobStore` (`put/get/delete/signedUrl`) | `infra/blob/` | local disk, S3-compatible |
| `Bus` (`publish`, `subscribe(workspaceId, fn)`) — payloads ids-only, < 8 KB | `infra/bus/` | in-process → `LISTEN/NOTIFY` → Redis |
| `Auth` (session, user, `requireSession`, OAuth-provider/MCP token ops) | `infra/auth/` | Better Auth |
| `Jobs` (`enqueue(tx, job)`, `register`) | `infra/jobs/` | pg-boss |
| `Mailer`, `Push` | `infra/mail/`, `infra/push/` | SMTP/API; Web Push / FCM |

- **Contained, deliberately not wrapped:** React (web), Zod (everywhere), Fastify (`http/`,
  `routes.ts`), Drizzle (`repo.ts`, `tables.ts`, `db/`), Yjs + Hocuspocus + `@blocknote/server-util`
  (`modules/content/docs/` only), BlockNote React (`features/editor/` only).
- **Better Auth owns only** user, session, account, verification and OIDC/MCP-client tables.
  We own tenancy (workspaces, teams, members, invitations). Its schema is generated into
  `identity/tables.ts` and migrated by our drizzle-kit chain — never at runtime. User ids come
  from our `newId` (`generateId`).
- **New dependency:** say why in the commit (needed now, not trivially written, maintained, typed).
  Architecture-shaping (state, ORM, router, UI kit, editor, auth, queue) needs an ADR.
- **Licences:** allowlist MIT, Apache-2.0, BSD-2/3, ISC, 0BSD, MPL-2.0; anything else fails CI.
  **Never `@blocknote/xl-*`** (GPL): banned in ESLint and any `package.json`.
- **Pinning:** exact versions (`save-exact=true`), lockfile committed, CI `--frozen-lockfile`,
  Node via `engines` + `.nvmrc`, pnpm via `packageManager`.
- **Majors** of React, Fastify, Drizzle, Zod, BlockNote, Yjs, Hocuspocus, Better Auth, pg-boss:
  own PR, changelog read, golden + contract tests (§10). Never inside feature work.

## 5. Stored data & public contracts

Assume self-hosted instances run old versions, **skip releases**, restore old backups, and have
old tabs, PWAs, app-store builds and agents connected — and app-store builds newer than the
server. A **release** is a git tag `vX.Y.Z`. Procedures: `docs/ARCHITECTURE.md` §4.

| What | Version marker | Free (additive) | Breaking change needs |
|---|---|---|---|
| Postgres schema | drizzle-kit chain | new nullable/defaulted columns, tables, indexes | data transform **inside the migration**; expand/contract only for big backfills or > 1 server (§4.1) |
| JSONB (`config`, `payload`, `diff`), job payloads | `v` in the document | optional fields | new `v` + upgrade step in `parseX`, **kept forever** |
| Row property values | property type + `config` | — | new type or versioned config; never reinterpret stored values |
| Page body (Yjs) | `page_docs.schema_version` + `meta` map | new block types, optional props with defaults | bump + targeted Y edit migration, claimed once (§4.3) |
| REST `/api/v1` | URL | endpoints, optional inputs, output fields | new route or `/api/v2` + ADR |
| `/ws` events | `protocol` in `hello` | event types, optional fields | new protocol; older → `upgrade_required` |
| MCP tools | tool name | tools, optional params, output fields | new tool; old one deprecated, removed after 90 days |
| `localStorage` | key prefix `tn:v1:` | — | new prefix; parse failure discards |

- **Migrations: forward-only, never edited after merge,** run at boot under an advisory lock. The
  server refuses to start if our chain or pg-boss's schema version is newer than the code knows.
- **Ids, not names, everywhere stored:** properties, select/status **option ids**, view
  filters/sorts/groups, formula references. Renames never touch rows. Formula grammar is a contract
  (version in property `config`).
- **Dates:** date-only values stored as `YYYY-MM-DD`; datetimes as UTC instant + IANA zone.
  "Today"/relative filters take `now` and `zone` as arguments; `domain` never reads the clock.
- **Ordering:** fractional-index columns use `COLLATE "C"`, ties broken by id; only the server mints keys.
- **Readers tolerant, writers careful:** clients ignore unknown fields and event types; client
  enums/unions have an `unknown` fallback that the UI renders as "unsupported" (else a new output
  enum value is breaking). Writes are field-level patches, or carry `If-Match: <version>` and are
  rejected when stale — an old client must not round-trip away fields it cannot see. The server
  upgrades N-1 input.
- **Block type and prop names are permanent.** BlockNote's own default-block changes count as a
  `schema_version` bump. Editors send `editorSchemaVersion`; the server makes lower/missing read-only.
- `activity` is history: never rewritten except redaction tombstones (account deletion, purge).
- **Removal** of anything deprecated happens only in a major server release, noted in release notes.

## 6. Size limits (stricter than the 1,500-line ceiling)

| File kind | Soft (plan a split) | Hard (split before merge) |
|---|---:|---:|
| React component `.tsx` | 200 | 300 |
| Hook / store / client module `.ts` | 200 | 300 |
| `routes.ts`, MCP tool file | 150 | 250 |
| Service / repository / engine `.ts` | 600 | 1,000 |
| Contracts schema file, `tables.ts` | 200 | 300 |
| Test file | 400 | 600 |
| CSS file | 200 | 350 |

| Unit | Limit | Enforced by |
|---|---|---|
| Function body `.ts` | 40 soft, 60 hard | ESLint `max-lines-per-function` |
| Component function `.tsx` (JSX return ≤ 80) | 120 | ESLint override for `*.tsx` |
| Route / MCP tool handler | 15 lines (parse → service → reply) | review |
| Positional params | ≤ 3; more → options object | ESLint `max-params` |
| Block nesting | ≤ 3; early returns | ESLint `max-depth`, `complexity: 12` |
| Component props | ≤ 7; more → object prop or split | review |
| Exported components per file | 1 | review |

- `scripts/check-css-lines` covers `**/*.css` (ESLint cannot).


## 7. TypeScript

- **All code is TypeScript** (`.ts`/`.tsx`): apps, packages, tests, scripts, CLI, migrations
  helpers, build/tool config (`vite.config.ts`, `drizzle.config.ts`, `eslint.config.ts`). No new
  `.js`/`.mjs`/`.cjs`; the only exception is a config file a tool cannot load as TS (say so in a
  one-line comment). Scripts run via Node type stripping (as `pnpm fixtures` does).
- `strict` + `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`. Never loosen tsconfig.
- **No `any`**; unknown data is `unknown` until parsed. **No `as`** except `as const` and tests; no `!`.
- **Zod at every trust boundary:** HTTP params/query/body **and response** (Zod type provider →
  OpenAPI); `/ws` both ways; env (`env.ts` only); JSONB read + write; MCP inputs; job payloads;
  `localStorage`; fixtures and Notion exports.
- Types derive from schemas (`z.infer`); one schema per concept, in contracts.
- Branded ids (`z.string().brand<"RowId">()`). No TS `enum`; every `switch` on a union ends in
  `assertNever`. Named exports only (except where a tool requires default).

## 8. Server

- One Fastify plugin per module under `/api/v1/<module>`; `app.ts` wires, holds no logic.
- **Handlers:** validated input → service → reply. No SQL, permission logic or bus.
- **Services** take `(ctx, input)`, `ctx = { actor, workspaceId, clientMutationId, requestId, now }`,
  and serve REST, MCP, jobs and `cli/` alike.
- **Permissions:** service methods are built with `op(action, run)`, which calls the pure
  `domain` `can()` before `run`; a test asserts every exported method is an `op`.
- **`/ws` events are authorized per recipient socket**, on live fan-out and on replay; payloads are
  ids plus permitted fields; revoking access resets the socket. Never "send all, client filters".
- **Database:** one Postgres database (`DATABASE_URL`), one `pg` pool owned by `db/client.ts`
  (size from env, ~10). Everything borrows from it or from pg-boss's own pool; the `LISTEN` bus
  holds one dedicated connection. No ad-hoc `new Client()`/`new Pool()` elsewhere.
- **Tenancy:** repos get a workspace-scoped handle (`scoped(tx, workspaceId)`); an unscoped query
  is a bug. Postgres RLS is the later backstop.
- **Every domain write goes through `withWrite`:** tx → mutation + bump `version` → `seq` from
  `UPDATE workspace_counters … RETURNING` (commit order = seq order) → `activity` row → jobs
  enqueued on the same `pg` client → commit → `bus.publish`. **Exempt:** Hocuspocus doc saves,
  Better Auth and pg-boss internal writes.
- **Idempotency:** `clientMutationId` unique on `activity (workspace_id, client_mutation_id)`;
  a replay returns current state. Server mints one for MCP, jobs and CLI.
- **Errors:** services **throw** `AppError(code)`; the HTTP, MCP and job boundaries catch and map
  it. Codes are contract.
- Slow (> ~200 ms) or retryable work is a job: payload schema in contracts, idempotent handler.
- **Docs (`content/docs/`):** Hocuspocus `onAuthenticate` via `Auth`; store **merges** with the
  stored state (`Y.mergeUpdates`), never blind overwrite; migrations on load (§5); `blocks` and
  search rebuilt by debounced jobs and by `cli/rebuild-derived`.
- Logs carry `requestId`, `workspaceId`, `actorId`; `requestId` flows into `activity` and jobs.
  `/healthz`, `/readyz` (DB up, migrations current). `GET /api/v1/meta`: server version,
  protocol, capabilities, `minClientVersion`.

## 9. Web

- **State:** one store per feature: plain TS `store.ts` (state, actions, selectors) + thin
  `useStore.ts` (`useSyncExternalStore`). Normalized by id. A new state library is an ADR.
- **No fetching in `components/`.** `api.ts` is called by the store or the route-level view.
- **Optimistic writes:** `mutate()` mints `clientMutationId`, applies, records pending. Own echo →
  drop pending, adopt `version`; others' event → apply when `version` > local; HTTP error → roll
  back + surface code; `reset` → refetch the visible screen.
- **One socket module** (`common/realtime/socket.ts`): `/ws`, `protocol`, backoff, `hello{since, epoch}`;
  detects `seq` gaps and re-hellos; on `upgrade_required` stops reconnecting and prompts reload.
- Service worker: checks `/api/v1/meta` `minClientVersion` and prompts reload; never serves a stale
  shell against a newer protocol.
- **CSS:** `styles/tokens.css` holds every colour/spacing/font variable; co-located
  `<Component>.css`; classes prefixed by component (`.board-card__title`). stylelint
  (`selector-class-pattern`, `color-no-hex` outside tokens) enforces it.
- **BlockNote only in `features/editor/`**; block type/prop names come from contracts.
- `useEffect` only to sync with outside systems. URLs carry account and workspace (`/u/:n/w/:slug/...`).
  Clickable things are `<button>`/`<a>`.

## 10. Tests, fitness functions & gate

| Area | Must have |
|---|---|
| `domain` | Table-driven: every operator, empty/null, time zones (half-hour offsets, DST), week boundaries |
| `contracts` | `__fixtures__/<schema>/v<N>.json` for stored JSONB, job payloads, `/ws` events — **append-only**, all still parse and upgrade to latest |
| Services | Real Postgres: denied permission, `activity` row, job in tx, event after commit, idempotent replay, workspace isolation |
| Routes / MCP | `app.inject()` status + error shape; OpenAPI and MCP tool-list snapshots |
| Migrations | Empty → head; previous release's schema dump → head (once releases exist) |
| Doc bodies | Golden corpus: stored Y.Docs → same blocks JSON + Markdown after any editor/Yjs upgrade |
| Web stores | Optimistic apply / echo / rollback / reset, without React |
| UI flows | Smoke script, not per-component tests |

**Fitness functions** fail CI; each lands together with the code it guards (table in
`docs/ARCHITECTURE.md` §5). Don't build them ahead of their subject.

```bash
pnpm -r build && pnpm -r test   # tsc + vite; vitest incl. snapshots, fixtures, golden corpus
pnpm lint                       # eslint + stylelint + css line count
pnpm lint:deps                  # dependency-cruiser: layers, module order, no cycles, no deep imports
pnpm check:licenses
pnpm smoke                      # playwright; dev server must be running (default http://localhost:4319/)
```

- Run the gate; never report "passes" from memory. A new user-visible flow adds a smoke step.
- Smoke uses the running dev server: never start a second one on its port or kill one you did not start.
- Tests inject fixed `now`/`newId` and fake `Bus`, `BlobStore`, `Mailer`, `Push`; no sleeps.

## 11. ADRs

`docs/adr/NNNN-kebab-title.md`, from `0000-template.md`; immutable once accepted, superseded by a
new one. **Required only for:** an architecture-shaping dependency (add, replace, or major of a
stored-data owner: BlockNote/Yjs, Better Auth, pg-boss, Drizzle); a breaking change in §5; a
module split or table-ownership move. Everything else: a "why" line in the commit.

## 12. Before you finish

- [ ] No file over its §6 hard limit; touched files over soft limit have a split noted or done
- [ ] Imports respect §2–§4 (no deep import, no rightward module import, no vendor outside its owner, no other module's tables)
- [ ] All new code is TypeScript (§7); no `any`, no non-test `as`, no `process.env` outside `env.ts`, no `utils/`, no `Date.now()` in domain
- [ ] New wire/stored shapes are Zod schemas in contracts; JSONB carries `v`; stored refs are ids
- [ ] Stored/contract changes are additive or follow §5 (migration/upgrader, fixture added, ADR); no fixture edited
- [ ] Writes: `op` permission, `withWrite`, `clientMutationId`; durable reactions via in-tx job; events authorized per recipient
- [ ] Dependencies: none bumped in feature work; licence allowed; no `@blocknote/xl-*`
- [ ] Web: no fetch in `components/`; optimistic path handles echo, rollback, reset
- [ ] Tests per §10; full gate run and green, output checked
