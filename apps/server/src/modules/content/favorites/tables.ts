import { foreignKey, index, pgTable, primaryKey, text, timestamp, type PgTableExtraConfigValue } from "drizzle-orm/pg-core";
import { textC } from "../../../db/column-types.ts";
import { user } from "../../identity/tables.ts";
import { workspaces } from "../../workspaces/tables.ts";
import { pages } from "../pages/tables.ts";

/**
 * Per-user per-workspace page favorites.
 * Owned by `content` (same bounded context as `pages`, `page_docs`, `page_editors`),
 * with a composite FK `(workspace_id, page_id) -> pages(workspace_id, id) ON DELETE CASCADE`
 * so hard-deleted pages automatically clean up their favorite rows.
 */
export const favorites = pgTable(
  "favorites",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    pageId: text("page_id").notNull(),
    position: textC("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    primaryKey({ columns: [table.userId, table.pageId] }),
    foreignKey({
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
      name: "favorites_page_fk",
    }).onDelete("cascade"),
    index("favorites_user_workspace_idx").on(table.workspaceId, table.userId, table.position, table.pageId),
  ],
);
