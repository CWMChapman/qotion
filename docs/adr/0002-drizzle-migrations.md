# 0002: Drizzle ORM with a forward-only drizzle-kit migration chain

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** DB schema

## Context

- The original design notes decided Postgres + JSONB with a typed access layer; the schema is the
  durable contract every self-hosted instance replays, so migrations are a public contract.
- `team-notes-coding` §5: migrations are forward-only, never edited after merge, run at boot under
  an advisory lock, and the server refuses to start against a DB from a newer release.
- ARCHITECTURE §4.1: instances skip releases, restore old backups, and may run more than one
  server; the chain replays in order and expand → backfill → contract is only for big backfills or
  rolling deploys.
- `docs/toolchain.md` (toolchain spike): npm `latest` is `drizzle-orm@0.45.4` / `drizzle-kit@0.31.11`;
  1.0 is `beta` only. `drizzle-orm/migrator` `readMigrationFiles` reads `meta/_journal.json` and
  returns `folderMillis`, so the runner is format-agnostic across kit versions.
- Supply chain (exact pins, 7-day release age, allowlisted build scripts) and licences
  apply to both packages.

## Decision

1. **ORM:** Drizzle on Postgres. One owning module per table (`modules/<m>/tables.ts`); only that
   module's `repo.ts` reads/writes it; no SQL in services, routes or handlers (SKILL §2–§3, §8).
2. **Chain:** `drizzle-kit generate` writes SQL plus `meta/_journal.json` into
   `apps/server/src/db/migrations/`. The SQL is reviewed and merged; **never edited after merge** —
   a fix is a new migration. The journal is the source of truth for order, and `migrateToHead`
   enforces it (item 4).
3. **Boot:** `migrateToHead` takes `pg_advisory_lock(hashtext('tn:migrate'))`, applies the chain and
   releases the lock, so concurrent boots (or a second server) cannot double-apply.
4. **Refuse a newer DB:** compute the newest migration this code knows with
   `Math.max(0, ...readMigrationFiles({ migrationsFolder }).map((m) => m.folderMillis))` and compare
   it with the newest applied `created_at` in drizzle's bookkeeping table; when the DB is newer →
   `MigrationError("DB_NEWER_THAN_CODE")` and the server does not start. Using drizzle's own reader
   keeps the check independent of the kit's on-disk format. drizzle itself applies an entry only when
   its `when` is newer than the newest applied row and never compares the stored `hash`, so under the
   same lock we also require `when` to be strictly increasing along the journal
   (`MigrationError("CHAIN_OUT_OF_ORDER")`) and every applied row to match its file's hash
   (`MigrationError("MIGRATION_EDITED")`).
5. **Data transforms** are SQL inside the migration, with the code reading the new shape in the same
   commit; expand → migrate → contract only for big backfills or more than one server (§4.1).
6. **Better Auth schema** is generated into `modules/identity/tables.ts` and applied by this chain,
   never migrated at runtime (ADR-0001).
7. **Pins:** `drizzle-orm@0.45.4` and `drizzle-kit@0.31.11`, exact. A move to drizzle 1.x is a
   stored-data owner major → its own PR, changelog read, contract tests and a new ADR (SKILL §4).
8. **Gate:** `pnpm check:migrations` (`drizzle-kit check`) is part of the gate; an empty chain
   is `meta/_journal.json` = `{ "version": "7", "dialect": "postgresql", "entries": [] }`
   (hand-written because the kit writes nothing without a `tables.ts`; `drizzle-kit check` accepts it).
9. **Tests:** real Postgres via the shared harness: global setup refuses a DB
   name that does not start with `tn_` or contain `test`, resets schemas once per run and migrates to
   head; a migration test runs empty → head.

## Consequences

- A self-hosted instance that jumps N → N+3 replays the chain in order; nothing is skipped silently: an out-of-order entry or an edited applied migration fails boot.
- A DB from a newer release fails closed at boot instead of reading half-known tables.
- Repos are the rewrite surface if the ORM changes; services and contracts stay ORM-free.
- Drizzle 1.x (beta today) cannot be adopted inside feature work; it needs the major-upgrade path.
- Enforced by: `pnpm check:migrations`, the boot refusal, out-of-order and edited-migration tests, the empty → head migration test.

## Alternatives considered

- **Kysely:** typed query builder without a schema-migration story of its own; we would still need a
  migration tool and a schema source, i.e. two systems instead of one.
- **Prisma:** its own schema DSL, generated client and runtime; heavier, and its migration engine is
  a separate binary, which complicates self-hosting and the Node type-stripping toolchain.
- **Raw SQL + a hand-written migrator:** full control, but no schema-diff generation and a larger
  surface to test; Drizzle already generates the reviewed SQL we want.
- **No ORM (pg + query builders):** loses typed tables and the generated-SQL review loop this ADR
  depends on.
