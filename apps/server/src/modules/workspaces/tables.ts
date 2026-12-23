import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { user } from "../identity/tables.ts";

const textCollateC = customType<{ data: string }>({
  dataType: () => 'text COLLATE "C"',
});

export const workspaces = pgTable(
  "workspaces",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    icon: text("icon"),
    kind: text("kind").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Soft delete: set when the owner deletes the workspace, purged after 30 days. `deleted_by` has no FK.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by"),
  },
  (table) => [
    check("workspaces_slug_chk", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${table.slug}) <= 64`),
    check("workspaces_name_chk", sql`char_length(${table.name}) BETWEEN 1 AND 100`),
    check("workspaces_kind_chk", sql`${table.kind} IN ('personal', 'shared')`),
    uniqueIndex("workspaces_personal_uq")
      .on(table.createdBy)
      .where(sql`${table.kind} = 'personal'`),
  ],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    check("workspace_members_role_chk", sql`${table.role} IN ('owner', 'admin', 'member')`),
    index("workspace_members_user_id_idx").on(table.userId),
  ],
);

export const teams = pgTable(
  "teams",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    icon: text("icon"),
    visibility: text("visibility").notNull(),
    kind: text("kind").notNull().default("team"),
    ownerUserId: text("owner_user_id").references(() => user.id, { onDelete: "restrict" }),
    isDefault: boolean("is_default").notNull().default(false),
    position: textCollateC("position").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("teams_workspace_id_id_uq").on(table.workspaceId, table.id),
    check("teams_visibility_chk", sql`${table.visibility} IN ('open', 'closed', 'private')`),
    check("teams_kind_chk", sql`${table.kind} IN ('team', 'personal')`),
    uniqueIndex("teams_default_uq")
      .on(table.workspaceId)
      .where(sql`${table.isDefault}`),
    uniqueIndex("teams_personal_uq")
      .on(table.workspaceId, table.ownerUserId)
      .where(sql`${table.kind} = 'personal'`),
  ],
);

export const teamMembers = pgTable(
  "team_members",
  {
    workspaceId: text("workspace_id").notNull(),
    teamId: text("team_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.userId] }),
    foreignKey({
      columns: [table.workspaceId, table.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
      name: "team_members_team_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.userId],
      foreignColumns: [workspaceMembers.workspaceId, workspaceMembers.userId],
      name: "team_members_member_fk",
    }).onDelete("cascade"),
    check("team_members_role_chk", sql`${table.role} IN ('owner', 'member')`),
    index("team_members_user_id_idx").on(table.userId),
  ],
);

export const userPrefs = pgTable("user_prefs", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "restrict" }),
  theme: jsonb("theme").notNull(),
  lastWorkspaceId: text("last_workspace_id").references(() => workspaces.id, { onDelete: "set null" }),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Invitations. `email` NULL = link-only invite (member-only). The token is never stored:
// `nonce` + INVITE_SECRET recompute it, `token_hash` (sha256 hex) looks it up.
export const invitations = pgTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email"),
    role: text("role").notNull(),
    mode: text("mode").notNull(),
    nonce: text("nonce").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: text("accepted_by").references(() => user.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // A decline also sets `revoked_at`, so every "pending" predicate keeps working.
    declinedAt: timestamp("declined_at", { withTimezone: true }),
    declinedBy: text("declined_by").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    unique("invitations_workspace_id_id_uq").on(table.workspaceId, table.id),
    check("invitations_role_chk", sql`${table.role} IN ('admin', 'member')`),
    check("invitations_mode_chk", sql`${table.mode} IN ('strict', 'any')`),
    check("invitations_link_only_member_chk", sql`${table.email} IS NOT NULL OR ${table.role} = 'member'`),
    check("invitations_strict_email_chk", sql`${table.mode} = 'any' OR ${table.email} IS NOT NULL`),
    index("invitations_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("invitations_invited_by_created_idx").on(table.invitedBy, table.createdAt),
    index("invitations_email_created_idx")
      .on(table.email, table.createdAt)
      .where(sql`${table.email} IS NOT NULL`),
  ],
);

export const invitationTeams = pgTable(
  "invitation_teams",
  {
    workspaceId: text("workspace_id").notNull(),
    invitationId: text("invitation_id").notNull(),
    teamId: text("team_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.invitationId, table.teamId] }),
    foreignKey({
      columns: [table.workspaceId, table.invitationId],
      foreignColumns: [invitations.workspaceId, invitations.id],
      name: "invitation_teams_invitation_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
      name: "invitation_teams_team_fk",
    }).onDelete("cascade"),
  ],
);

// Closed teams: a request row never grants access; visibleTeamIds reads team_members only.
export const teamJoinRequests = pgTable(
  "team_join_requests",
  {
    workspaceId: text("workspace_id").notNull(),
    teamId: text("team_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.userId] }),
    foreignKey({
      columns: [table.workspaceId, table.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
      name: "team_join_requests_team_fk",
    }).onDelete("cascade"),
    index("team_join_requests_workspace_team_idx").on(table.workspaceId, table.teamId),
  ],
);

// One row per (consent, workspace) the user granted to an OAuth client. `client_id` is Better Auth's key (no FK).
export const mcpGrants = pgTable(
  "mcp_grants",
  {
    id: text("id").primaryKey(),
    consentId: text("consent_id").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    clientId: text("client_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // When the user first consented to this connection; kept across edits so the 90-day cap does not restart.
    consentedAt: timestamp("consented_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    unique("mcp_grants_consent_workspace_uq").on(table.consentId, table.workspaceId),
    unique("mcp_grants_workspace_id_id_uq").on(table.workspaceId, table.id),
    index("mcp_grants_user_client_active_idx")
      .on(table.userId, table.clientId)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);

// Personal API tokens, bound to one workspace. Only the SHA-256 hex of the token is stored.
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 64 }).notNull(),
    prefix: varchar("prefix", { length: 12 }).notNull(),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    scope: text("scope").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    unique("api_tokens_workspace_id_id_uq").on(table.workspaceId, table.id),
    check("api_tokens_scope_chk", sql`${table.scope} IN ('read', 'read_write')`),
    index("api_tokens_user_workspace_active_idx")
      .on(table.userId, table.workspaceId)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);
