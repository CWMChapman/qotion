import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, type PgTableExtraConfigValue } from "drizzle-orm/pg-core";
import type { CommentBody, ThreadAnchor } from "@tn/core/contracts";
import { workspaces } from "../workspaces/tables.ts";

// No FK to `pages`: a daily purge-orphans job removes threads of missing pages.
export const commentThreads = pgTable(
  "comment_threads",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    pageId: text("page_id").notNull(),
    // Cached from page facts for `withWrite`; refreshed on every write.
    teamId: text("team_id"),
    // The thread's primary block (a range's start block); null exactly for a page-level thread.
    blockId: text("block_id"),
    anchorKind: text("anchor_kind").notNull().default("page"),
    anchor: jsonb("anchor").$type<ThreadAnchor>().notNull(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by"),
    version: integer("version").notNull().default(1),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("comment_threads_workspace_id_id_uq").on(table.workspaceId, table.id),
    check("comment_threads_block_id_chk", sql`${table.blockId} IS NULL OR ${table.blockId} ~ '^[A-Za-z0-9_-]{1,64}$'`),
    check("comment_threads_resolved_chk", sql`(${table.resolvedAt} IS NULL) = (${table.resolvedBy} IS NULL)`),
    check("comment_threads_anchor_kind_chk", sql`${table.anchorKind} IN ('page','block','range')`),
    check(
      "comment_threads_anchor_match_chk",
      sql`${table.anchor}->>'kind' = ${table.anchorKind} AND (${table.anchor}->>'v') IS NOT NULL`,
    ),
    check("comment_threads_block_page_chk", sql`(${table.anchorKind} = 'page') = (${table.blockId} IS NULL)`),
    check("comment_threads_anchor_block_chk", sql`${table.anchorKind} = 'page' OR ${table.anchor}->>'blockId' = ${table.blockId}`),
    index("comment_threads_page_idx").on(table.workspaceId, table.pageId),
    index("comment_threads_page_activity_idx").on(table.workspaceId, table.pageId, table.lastActivityAt.desc().nullsFirst(), table.id),
  ],
);

export const comments = pgTable(
  "comments",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    threadId: text("thread_id").notNull(),
    authorId: text("author_id").notNull(),
    actorKind: text("actor_kind").notNull(),
    actorClientId: text("actor_client_id"),
    // NULL after delete: a soft delete keeps the thread shape, never the text.
    body: jsonb("body").$type<CommentBody>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("comments_workspace_id_id_uq").on(table.workspaceId, table.id),
    foreignKey({
      columns: [table.workspaceId, table.threadId],
      foreignColumns: [commentThreads.workspaceId, commentThreads.id],
      name: "comments_thread_fk",
    }).onDelete("cascade"),
    check("comments_actor_kind_chk", sql`${table.actorKind} IN ('user', 'agent')`),
    check("comments_body_deleted_chk", sql`(${table.deletedAt} IS NULL) = (${table.body} IS NOT NULL)`),
    index("comments_thread_idx").on(table.workspaceId, table.threadId, table.createdAt),
  ],
);

export const mentions = pgTable(
  "mentions",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    pageId: text("page_id").notNull(),
    userId: text("user_id").notNull(),
    // Null when unknown (body mentions with no tracked editor).
    createdBy: text("created_by"),
    // `body:<blockId>` or `comment:<commentId>`.
    sourceKey: text("source_key").notNull(),
    commentId: text("comment_id"),
    // Body tombstone; purged after 24 h.
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    // MATCH SIMPLE: a null comment_id (body mention) skips the check; a set one must be in the same workspace.
    foreignKey({
      columns: [table.workspaceId, table.commentId],
      foreignColumns: [comments.workspaceId, comments.id],
      name: "mentions_comment_fk",
    }).onDelete("cascade"),
    uniqueIndex("mentions_source_uq").on(table.workspaceId, table.pageId, table.sourceKey, table.userId),
    index("mentions_user_idx").on(table.workspaceId, table.userId),
    index("mentions_comment_idx").on(table.workspaceId, table.commentId),
  ],
);
