# 0004: BlockNote + Yjs + Hocuspocus — the Y.Doc is the page-body source of truth

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Maintainer
- **Supersedes:** none
- **Affects contracts:** doc schema (page bodies), DB schema (`page_docs`, derived `blocks`)

## Context

- The original design notes: BlockNote is the editor, Yjs the CRDT for page bodies, Hocuspocus the
  sync library — running inside the one Fastify server on `/collab`, never its own port.
- The original design notes: the Yjs binary is the source of truth; `blocks` is a derived copy rebuilt
  on save for search, MCP and export; row properties are plain API writes, not Yjs.
- ARCHITECTURE §4.3: merge on save, targeted Y edits for migrations, compare-and-set claim, golden
  corpus. SKILL §5: block type and property names are permanent; an editor schema change is a
  `schema_version` bump.
- Markdown ↔ blocks lives server-side in `content/docs`, sanitized; the server
  never fetches a user-supplied URL.
- Licence rule (SKILL §4): **never `@blocknote/xl-*`** (GPL) — banned in ESLint and in any
  `package.json`; BlockNote/Mantine imports are confined to `features/editor/`.

## Decision

1. **Source of truth:** `page_docs.ydoc` (bytea) is the page body. `blocks` (flattened JSON) and the
   search columns are derived, rebuilt by debounced jobs and by `cli/rebuild-derived`; they are never
   written directly.
2. **Saves merge, never overwrite:** store `Y.mergeUpdates(storedState, incomingUpdate)` so two
   servers, a retried save or an offline client never replaces concurrent edits.
3. **Schema version:** `page_docs.schema_version` mirrors the document's `meta.schemaVersion`.
4. **Migrations are targeted Y edits:** a migration (`contracts/doc/migrations/<N>.ts`) makes
   targeted edits on the `Y.XmlFragment` (set an attribute, rename a node type in place), never a
   rebuild from JSON — a rebuild destroys item identity, so offline clients' edits would land in
   deleted nodes.
5. **Migration claim:** applied in `onLoadDocument` by compare-and-set
   `UPDATE page_docs SET schema_version = N WHERE page_id = $1 AND schema_version = N-1`; only the
   winner migrates, so multiple servers never double-apply.
6. **Editors declare their schema:** `editorSchemaVersion` travels in the Hocuspocus connection
   params **from day 1**. Missing or lower than the doc's → `connection.readOnly = true` plus a reload
   prompt, enforced server-side (an old editor would drop unknown nodes and sync the deletion).
7. **Names are permanent:** block types and property names are a stored contract; a BlockNote default
   block change is a `schema_version` bump, not an in-place rename.
8. **Golden corpus:** stored Y.Doc updates from each schema version load, migrate and convert to the
   same blocks JSON and Markdown after any BlockNote, Yjs or Hocuspocus upgrade
   (`modules/content/docs/__golden__/`); the corpus is the upgrade gate.
9. **Placement and licence:** BlockNote React only in `apps/web/src/features/editor/` (ESLint-enforced
   from the start); `@blocknote/xl-*` is banned everywhere; `@blocknote/server-util` + our block schema live
   in `modules/content/docs/`.
10. **Auth and awareness:** `onAuthenticate` resolves the session through the `Auth` port; per-document
    authorization comes from the page row (workspace + team visibility); awareness is stamped from the
    session. Revoking access closes the connection.
11. **Markdown ↔ blocks:** one server-side converter used by MCP, the importer and
    the `blocks` derivation; drops raw HTML, allows `http|https|mailto` links only, accepts
    `/api/v1/files/<id>` or https images; the server never fetches a user-supplied URL.

## Consequences

- The body is opaque to SQL; `blocks`, Markdown export and search are the readable escape hatch.
- Migrations that rebuild from JSON are forbidden, which protects offline edits but means every schema
  change needs a targeted edit written and golden-tested.
- Editor upgrades become a reviewed diff (golden corpus) instead of silent data loss.
- Enforced by: ESLint vendor ban, golden-corpus test, `editorSchemaVersion` read-only test, CAS-claim
  test, merge test, hostile-content golden cases.

## Alternatives considered

- **JSON body in a column:** simpler reads, but no CRDT merge, no offline editing and last-writer-wins
  would lose concurrent typing.
- **ProseMirror without Yjs:** would need our own conflict handling and offline sync; Hocuspocus/Yjs
  already provide both.
- **Tiptap or Lexical:** viable editors, but BlockNote ships the Notion-style block schema and
  server-side conversion we need, and the prototype already uses it.
- **Rebuilding documents from JSON on migration:** rejected — it destroys item identity and drops
  offline edits.
