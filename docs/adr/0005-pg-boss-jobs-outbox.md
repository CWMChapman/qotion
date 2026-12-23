# 0005: pg-boss for durable jobs, enqueued inside the write transaction (outbox)

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** jobs

## Context

- The original design notes: "Jobs: email, push, digests, import (pg-boss queue in Postgres)" — one
  service to run beside Postgres keeps the self-hosted deployment to one image plus a database (R1).
- SKILL §3: a durable reaction (notify, email, re-derive blocks, index, cross-module delete) is a
  pg-boss job **enqueued inside the write transaction**; live UI fan-out is `bus.publish` after commit
  and never drives business logic.
- SKILL §8: every domain write goes through `withWrite`; slow (> ~200 ms) or retryable work is a job.
- ARCHITECTURE §4.7: `Jobs.enqueue(tx, job)` uses pg-boss's `db: { executeSql }` option bound to the
  same `pg` client as the Drizzle transaction, so the job commits or rolls back with the write.
- Ports are picked per environment (real pg-boss in dev/prod, drained inline in tests);
  `notify-activity` is enqueued in-tx for watches.

## Decision

1. **Port:** `Jobs` (`enqueue(tx, job)`, `register(name, handler)`) owned by `infra/jobs/`, with pg-boss
   as the implementation. Vendor types (`Job`, queue names) never leak past `infra/` (SKILL §4).
2. **Outbox:** `enqueue(tx, job)` passes pg-boss `db: { executeSql }` bound to the write tx's `pg`
   client, so the job row commits or rolls back atomically with the domain write. Nothing is enqueued
   outside `withWrite`.
3. **Versioned payloads:** every payload carries `v`, its Zod schema lives in
   `contracts/jobs.ts`, and readers upgrade N-1 inputs through a kept-forever upgrade chain
   (ARCHITECTURE §4.2). Optional fields may be added; a breaking change is a new `v` plus an upgrade
   step.
4. **Idempotent handlers:** handlers are keyed by ids and safe to replay (a retry or a duplicate
   enqueue produces the same result); they never assume single delivery.
5. **Refuse a newer DB:** at boot, compare pg-boss's recorded schema version with the version this code
   knows; a newer DB → the server does not start (SKILL §5), alongside the drizzle-chain refusal
   (ADR-0002).
6. **Schema ownership:** pg-boss installs/migrates its own schema at boot under the same startup
   sequence; our drizzle chain owns every other table, and the two are never mixed.
7. **Tests drain inline:** the harness runs queued jobs synchronously (no sleeps, no polling) and the
   clock/ids are fixed; a job that is not drained in a test is a test bug.
8. **Separation from the bus:** `bus.publish` happens after commit and only fans out to `/ws`; it is
   lossy by design and never triggers business work (SKILL §3).

## Consequences

- A rolled-back write leaves no job behind; a committed write always has its durable reaction queued.
- Jobs scheduled or retrying across many releases still parse because upgrade steps are kept forever.
- Handlers must be written idempotently from the start; a non-idempotent handler is a correctness bug,
  not a style issue.
- Enforced by: the in-tx job rollback test, the idempotent-replay test, payload fixture parse tests,
  and the boot refusal test.

## Alternatives considered

- **graphile-worker:** also Postgres-backed, but pg-boss's `executeSql` hook binds a job to the exact
  write transaction, which is the outbox property this ADR needs; graphile-worker's enqueue path does
  not offer the same transaction binding.
- **BullMQ:** requires Redis, i.e. a second service and a second failure domain for self-hosting (R1);
  rejected until we outgrow one server.
- **In-process queue / `setImmediate`:** loses jobs on restart and cannot survive a crash between
  commit and handling; rejected.
- **A jobs table we poll ourselves:** possible, but re-implements retries, backoff, scheduling and
  locking that pg-boss already provides and tests.
