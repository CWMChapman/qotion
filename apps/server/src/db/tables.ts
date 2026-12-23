import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { workspaces } from "../modules/workspaces/tables.ts";

export const activity = pgTable(
  "activity",
  {
    id: text("id").primaryKey(),
    seq: bigint("seq", { mode: "number" }).notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    // History survives team deletion; used as /ws per-recipient filter key.
    teamId: text("team_id"),
    // Set on page.moved: the team the page left, so its old audience can be told `page.left`.
    fromTeamId: text("from_team_id"),
    // "system" for the system actor (no FK to user).
    actorId: text("actor_id").notNull(),
    actorKind: text("actor_kind").notNull(),
    actorClientId: text("actor_client_id"),
    clientMutationId: text("client_mutation_id").notNull(),
    verb: text("verb").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    diff: jsonb("diff"),
    event: jsonb("event"),
    requestId: text("request_id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("activity_actor_kind_chk", sql`${table.actorKind} IN ('user', 'agent', 'system')`),
    // 'system' is the one actor id with no user row; it and the system kind imply each other.
    check("activity_actor_system_chk", sql`(${table.actorKind} = 'system') = (${table.actorId} = 'system')`),
    unique("activity_workspace_seq_uq").on(table.workspaceId, table.seq),
    unique("activity_idempotency_uq").on(table.workspaceId, table.actorId, table.clientMutationId),
    index("activity_target_idx").on(table.workspaceId, table.targetType, table.targetId),
  ],
);

export const workspaceCounters = pgTable("workspace_counters", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "restrict" }),
  seq: bigint("seq", { mode: "number" }).notNull().default(0),
});

export const installMeta = pgTable(
  "install_meta",
  {
    id: smallint("id").primaryKey(),
    epoch: text("epoch").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("install_meta_singleton_chk", sql`${table.id} = 1`)],
);
