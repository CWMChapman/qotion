import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, type PgTableExtraConfigValue } from "drizzle-orm/pg-core";
import type { NotificationPayload, NotificationPrefs } from "@tn/core/contracts";
import { user } from "../identity/tables.ts";
import { workspaces } from "../workspaces/tables.ts";

// No FK to `pages`: a daily purge-orphans job removes rows of missing pages.
export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    // Null for notices about a team or the workspace rather than a page.
    pageId: text("page_id"),
    // Set for team notices; no FK, like `page_id`.
    teamId: text("team_id"),
    type: text("type").notNull(),
    // Ids only; never page or comment text.
    payload: jsonb("payload").$type<NotificationPayload>().notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("notifications_workspace_id_id_uq").on(table.workspaceId, table.id),
    unique("notifications_dedupe_uq").on(table.userId, table.dedupeKey),
    check("notifications_type_chk", sql`${table.type} IN ('mention', 'comment', 'status_change', 'team_join_request', 'team_join_approved', 'team_added', 'role_changed', 'person_assigned', 'invite_accepted', 'invite_declined')`),
    index("notifications_inbox_idx").on(table.workspaceId, table.userId, table.createdAt.desc(), table.id.desc()),
    index("notifications_unread_idx")
      .on(table.workspaceId, table.userId)
      .where(sql`${table.readAt} IS NULL`),
    index("notifications_pushed_idx").on(table.userId, table.pushedAt),
    index("notifications_emailed_idx").on(table.userId, table.emailedAt),
    index("notifications_page_idx").on(table.workspaceId, table.pageId),
  ],
);

export const notificationPrefs = pgTable(
  "notification_prefs",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    config: jsonb("config").$type<NotificationPrefs>().notNull(),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [primaryKey({ columns: [table.workspaceId, table.userId] })],
);

export const pageWatches = pgTable(
  "page_watches",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    pageId: text("page_id").notNull(),
    state: text("state").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({ columns: [table.workspaceId, table.userId, table.pageId] }),
    check("page_watches_state_chk", sql`${table.state} IN ('watch', 'mute')`),
    index("page_watches_page_idx").on(table.workspaceId, table.pageId),
  ],
);

// User-level (no workspace_id), like sessions. `session_id` is deliberately not an FK: the session-revoked handler deletes rows.
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    label: text("label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    failureCount: integer("failure_count").notNull().default(0),
  },
  (table): PgTableExtraConfigValue[] => [
    uniqueIndex("push_subscriptions_endpoint_user_uq").on(table.endpoint, table.userId),
    index("push_subscriptions_session_idx").on(table.sessionId),
    index("push_subscriptions_user_idx").on(table.userId),
  ],
);

export const digestRuns = pgTable(
  "digest_runs",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    day: date("day", { mode: "string" }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [primaryKey({ columns: [table.workspaceId, table.userId, table.day] })],
);
