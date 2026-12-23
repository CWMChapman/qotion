import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { workspaces } from "../workspaces/tables.ts";

export const files = pgTable(
  "files",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    // Origin page. No FK: pages live in the content module.
    pageId: text("page_id").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    sniffedMime: text("sniffed_mime"),
    size: bigint("size", { mode: "number" }).notNull(),
    sha256: text("sha256"),
    uploadKey: text("upload_key").notNull(),
    storageKey: text("storage_key"),
    thumbKey: text("thumb_key"),
    status: text("status").notNull(),
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    unreferencedSince: timestamp("unreferenced_since", { withTimezone: true }),
  },
  (table) => [
    unique("files_workspace_id_id_uq").on(table.workspaceId, table.id),
    check("files_status_chk", sql`${table.status} IN ('pending', 'processing', 'ready', 'failed', 'deleted')`),
    check("files_name_chk", sql`char_length(${table.name}) BETWEEN 1 AND 255`),
    index("files_status_created_idx").on(table.status, table.createdAt),
    index("files_unreferenced_idx").on(table.unreferencedSince),
  ],
);

export const fileRefs = pgTable(
  "file_refs",
  {
    workspaceId: text("workspace_id").notNull(),
    fileId: text("file_id").notNull(),
    pageId: text("page_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.fileId, table.pageId] }),
    foreignKey({
      columns: [table.workspaceId, table.fileId],
      foreignColumns: [files.workspaceId, files.id],
      name: "file_refs_file_fk",
    }).onDelete("cascade"),
    index("file_refs_page_idx").on(table.workspaceId, table.pageId),
  ],
);
