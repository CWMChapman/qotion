# 0006: Fastify + Zod type provider + OpenAPI, with the API-documentation machinery

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** REST (`/api/v1`), MCP tools, `/ws` events

## Context

- The original design notes: JSON over REST under `/api/v1`; every route defined by a Zod schema, which
  gives validation, types, a typed client and a generated **OpenAPI** spec. A future KMP client is
  generated from that spec, so every schema needs a registry name (`$ref` components) and unions must
  be discriminated by `type`.
- Standing requirement: every REST route has a Zod request/response
  schema in `@tn/core/contracts`, registered in OpenAPI with summary, description, params, error
  responses with the standard error shape, auth requirement and example; a committed
  `apps/server/openapi.v1.json` snapshot test, a served `/api/v1/openapi.json` and a human reference
  at `/api/docs`; **no route without a schema, docs and an `app.inject()` test**. The same for MCP
  tools (description + input schema; tool-list snapshot) and `/ws` events (documented in contracts).
- Registry names → `$ref`, discriminated unions and a `/ws` event export; Node type stripping in dev/test and an
  esbuild bundle in prod; one origin in dev.
- SKILL §7 (Zod at every boundary, types derive from schemas), §5 (readers tolerant), §10 (OpenAPI
  snapshot; fitness functions land with their subject).
- Toolchain spike (`docs/toolchain.md`): TS 7's package has no classic JS API; typescript-eslint throws
  and dependency-cruiser cruises 0 TS modules. Adopted `.pnpmfile.mjs` `readPackage` hook pinning
  `typescript@5.9.3` inside lint tooling only; ESLint is **not** type-aware. Node type stripping works
  through the workspace symlink. A `.meta({ id })` response schema yields `components.schemas.Probe`
  plus a `$ref`, so no explicit registry is needed by the provider.

## Decision

### Named schemas and tolerant readers

1. Every contract Zod schema carries a registry name: `.meta({ id: "<Name>" })` → OpenAPI
   `components.schemas` `$ref`. Anonymous component names
   (`/^(def-|__schema)\d+/`) fail the conformance test.
2. Unions are discriminated by a `type` field (→ `oneOf` + `discriminator` → Kotlin sealed classes).
3. Readers tolerant, writers careful (SKILL §5): every client enum/union has an `unknown`/`unsupported`
   fallback the UI renders as "unsupported"; strict schemas are for writers and REST inputs, tolerant
   `parseX` for every reader.

### The standing API-docs rule (verbatim)

| Piece | Rule |
|---|---|
| Route fields | `operationId` (unique camelCase), `summary` ≤ 80, `description` ≥ 20, `tags` (declared in `API_TAGS`), `auth`, params/query/body schemas, success `status` + `schema` + `description` + `example` (parsed by `schema` at registration), `errors` |
| Errors | each listed code → `responses[ERROR_STATUS[code]]` = `$ref ApiError`, description lists the codes; auto: `VALIDATION_FAILED` if any input, `UNAUTHENTICATED` if `auth ≠ public`, `INTERNAL` always |
| Auth | `public` → `security: []`; `session` → `[{ session: [] }]`; `session_or_token` → `[{ session: [] }, { bearer: [] }]`; `components.securitySchemes` `session` (cookie) + `bearer` (http) declared up front; the real cookie name is set with the auth wiring |
| Schemas | contracts registry ids → `components.schemas` `$ref`; no anonymous component names (`/^(def-|__schema)\d+/` fails the test) |
| Examples | stored in a side map keyed by `operationId`; `injectExamples` (in `openapi.ts` `transformObject`) writes `responses[status].content["application/json"].example` — independent of swagger's example handling |
| Guard | `onRoute`: URL starts `/api/v1/` and `schema.operationId` not in `documentedOperations()` → `RouteDocError("ROUTE_WITHOUT_DOCS")` at registration (boot fails) |
| Served | `GET /api/v1/openapi.json` always (public, operationId `getOpenApi`, response `OpenApiDocument`); `GET /api/docs` Scalar when `env.apiDocs` (`hide: true`, not under `/api/v1`) |
| Snapshot | `apps/server/openapi.v1.json` via `expect(spec).toMatchFileSnapshot(...)`; update with `pnpm --filter @tn/server exec vitest run -u` (the `/ws` export and kotlin gen are separate) |
| Coverage | `route-coverage.test.ts`: every `operationId` in the spec appears as a quoted string in some `apps/server/src/**/*.test.ts` (convention: each route test `describe("<operationId>")`) |
| MCP / `/ws` | `defineTool` / `defineEvent` in contracts (`docs.ts`); tool-list snapshot `apps/server/mcp-tools.v1.json` lands with the MCP surface, `events.v1.schema.json` with the `/ws` events (fitness functions land with their subject) |

4. `routeSchema(doc)` is the **only** way to declare an `/api/v1` route schema; it returns the Fastify
   schema plus `operationId` and records the doc in `documentedOperations()`.
5. `ApiError` is the one registered error response, with `ERROR_STATUS` mapping each known code to its
   status (400/401/403/404/409/409/429/500); `errors` lists only codes the route can produce.
6. Auth maps to OpenAPI `security` as in the table; the cookie name is fixed with the auth wiring and the snapshot
   updated then, never in a feature turn.
7. `GET /api/v1/openapi.json` is served in every mode (public contract for agents); Scalar at
   `/api/docs` is the dev/test default and prod opt-in (`API_DOCS=on`).
8. Snapshot and coverage are fitness functions from the start; the spec changes only with a reviewed snapshot
   update, and a breaking change needs a new route or `/api/v2` + ADR (ARCHITECTURE §4.4).
9. MCP: `defineTool` requires `name` (`/^[a-z][a-z0-9_]{2,63}$/`), `title`, `description` ≥ 20 chars,
   input/output Zod schemas and a parsing example; the tool-list snapshot lands with the MCP surface.
10. `/ws`: `defineEvent` requires `type` (`/^[a-z][a-z0-9_.]{2,63}$/`), a description, a payload schema
    and a parsing example; `events.v1.schema.json` lands with the `/ws` events.

### Toolchain

11. `typescript@7.0.2` is the compiler everywhere; ESLint is not type-aware. The `.pnpmfile.mjs` hook
    pins `typescript@5.9.3` only inside `typescript-eslint`, `@typescript-eslint/*`, `ts-api-utils`
    and `dependency-cruiser`; remove it when typescript-eslint supports TS ≥ 7.1 (issue #10940).
12. Dev and tests run TypeScript directly via Node ≥ 24 type stripping with explicit `.ts` specifiers
   ; prod is an esbuild bundle with `define` and a dist-only image.
13. Every Zod schema crossing a boundary is validated: HTTP params/query/body **and response**, `/ws`
    both ways, JSONB read + write, MCP inputs, job payloads, `localStorage`, fixtures (SKILL §7).

## Consequences

- Adding a route = a contracts schema + `routeSchema` + a `describe("<operationId>")` `app.inject()`
  test; the `onRoute` guard makes an undocumented `/api/v1` route a boot error, not a review miss.
- Spec drift is caught by the snapshot; the KMP generator consumes named `$ref`s and discriminated
  unions instead of anonymous inline types.
- The lint hook is a temporary workaround with a named removal condition; it never changes the
  compiler every package uses.
- MCP and `/ws` doc contracts exist from the start even though their subjects land later; their snapshots
  arrive with the subject, per SKILL §10.

## Alternatives considered

- **Hand-written OpenAPI YAML:** drifts from the Zod schemas and from route behaviour; rejected.
- **Redoc:** static rendering only; no examples or error responses derived from schemas.
- **Generated `docs/api/*.md`:** the fallback if Scalar's assets need a CSP exception, not
  the default; it would still be generated from the same spec.
- **tRPC / GraphQL:** rejected in the original design notes (TypeScript-only / more machinery than the
  screens need).
- **Typed ESLint (parserOptions.project):** unavailable with TS 7 and unnecessary for the §6/§7 checks.
