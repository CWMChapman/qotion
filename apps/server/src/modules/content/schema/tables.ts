import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";
import { textC } from "../../../db/column-types.ts";
import { collections, pages } from "../pages/tables.ts";

export { collections };

export const collectionProperties = pgTable(
  "collection_properties",
  {
    workspaceId: text("workspace_id").notNull(),
    id: text("id").notNull(),
    collectionId: text("collection_id").notNull(),
    def: jsonb("def").notNull(),
    position: textC("position").notNull(),
    version: integer("version").notNull().default(1),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({ columns: [table.workspaceId, table.id] }),
    foreignKey({
      columns: [table.workspaceId, table.collectionId],
      foreignColumns: [collections.workspaceId, collections.id],
      name: "collection_properties_collection_fk",
    }).onDelete("cascade"),
    uniqueIndex("collection_properties_title_uq")
      .on(table.workspaceId, table.collectionId)
      .where(sql`${table.def}->>'type' = 'title' AND ${table.deletedAt} IS NULL`),
    index("collection_properties_list_idx").on(table.workspaceId, table.collectionId, table.position),
  ],
);

export const views = pgTable(
  "views",
  {
    workspaceId: text("workspace_id").notNull(),
    id: text("id").notNull(),
    collectionId: text("collection_id").notNull(),
    hostPageId: text("host_page_id"),
    config: jsonb("config").notNull(),
    position: textC("position").notNull(),
    version: integer("version").notNull().default(1),
    orphanedAt: timestamp("orphaned_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({ columns: [table.workspaceId, table.id] }),
    foreignKey({
      columns: [table.workspaceId, table.collectionId],
      foreignColumns: [collections.workspaceId, collections.id],
      name: "views_collection_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.hostPageId],
      foreignColumns: [pages.workspaceId, pages.id],
      name: "views_host_page_fk",
    }).onDelete("cascade"),
    index("views_siblings_idx").on(table.workspaceId, table.collectionId, table.hostPageId, table.position),
  ],
);

export const pageEmbeds = pgTable(
  "page_embeds",
  {
    workspaceId: text("workspace_id").notNull(),
    pageId: text("page_id").notNull(),
    collectionId: text("collection_id").notNull(),
    viewId: text("view_id").notNull(),
    kind: text("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({ columns: [table.workspaceId, table.pageId, table.viewId] }),
    foreignKey({
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
      name: "page_embeds_page_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.collectionId],
      foreignColumns: [collections.workspaceId, collections.id],
      name: "page_embeds_collection_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.viewId],
      foreignColumns: [views.workspaceId, views.id],
      name: "page_embeds_view_fk",
    }).onDelete("cascade"),
    check("page_embeds_kind_chk", sql`${table.kind} IN ('owned', 'reference')`),
  ],
);
