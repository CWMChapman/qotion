import { foreignKey, index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { pages } from "../../pages/tables.ts";

/** Who recently edited a page (body mention `created_by` attribution). */
export const pageEditors = pgTable(
  "page_editors",
  {
    workspaceId: text("workspace_id").notNull(),
    pageId: text("page_id").notNull(),
    userId: text("user_id").notNull(),
    lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.pageId, table.userId] }),
    foreignKey({
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
      name: "page_editors_page_fk",
    }).onDelete("cascade"),
    index("page_editors_recent_idx").on(table.workspaceId, table.pageId, table.lastAt.desc()),
  ],
);
