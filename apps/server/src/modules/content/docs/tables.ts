import { sql } from "drizzle-orm";
import { foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { bytea, tsvector } from "../../../db/column-types.ts";
import { pages } from "../pages/tables.ts";

export const pageDocs = pgTable(
  "page_docs",
  {
    pageId: text("page_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    ydoc: bytea("ydoc").notNull(),
    schemaVersion: integer("schema_version").notNull().default(1),
    // Derived from the document body by the derive job.
    bodyText: text("body_text").notNull().default(""),
    bodyTsv: tsvector("body_tsv").generatedAlwaysAs(sql`to_tsvector('simple', body_text)`),
    // RowPreview v1 for board cards, derived from the body by the derive job; null until derived.
    preview: jsonb("preview"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
      name: "page_docs_page_fk",
    }).onDelete("cascade"),
    index("page_docs_body_tsv_idx").using("gin", table.bodyTsv),
  ],
);

/** Derived from `page_docs.ydoc`; rebuilt whole per page. */
export const blocks = pgTable(
  "blocks",
  {
    workspaceId: text("workspace_id").notNull(),
    pageId: text("page_id").notNull(),
    id: text("id").notNull(),
    parentBlockId: text("parent_block_id"),
    type: text("type").notNull(),
    props: jsonb("props").notNull(),
    content: jsonb("content").notNull(),
    ord: integer("ord").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pageId, table.id] }),
    foreignKey({
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
      name: "blocks_page_fk",
    }).onDelete("cascade"),
    index("blocks_order_idx").on(table.pageId, table.parentBlockId, table.ord),
  ],
);
