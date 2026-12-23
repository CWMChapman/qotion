import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import * as Y from "yjs";
import { PageId, type TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import type { Db } from "../../src/db/client.ts";
import { pageDocs } from "../../src/modules/content/docs/tables.ts";
import { createPagesPort, type PagesPort } from "../../src/modules/content/pages/access.ts";
import { pages } from "../../src/modules/content/pages/tables.ts";
import { FIXED_NOW } from "./clock.ts";

type Orm = Db["orm"];

/** Test-only: a page (and its empty `page_docs` row) inserted directly, bypassing services and `withWrite`. */
export async function seedPage(
  orm: Orm,
  input: {
    workspaceId: WorkspaceId;
    teamId: TeamId;
    createdBy: UserId;
    title?: string;
    parentPageId?: PageId;
    position?: string;
    trashedAt?: Date;
    trashedRootId?: PageId;
  },
): Promise<PageId> {
  const id = PageId.parse(randomUUID());
  await orm.insert(pages).values({
    id,
    workspaceId: input.workspaceId,
    teamId: input.teamId,
    parentType: input.parentPageId === undefined ? "team" : "page",
    parentPageId: input.parentPageId ?? null,
    title: input.title ?? "",
    position: input.position ?? "a0",
    createdBy: input.createdBy,
    updatedBy: input.createdBy,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    trashedAt: input.trashedAt ?? null,
    trashedBy: input.trashedAt === undefined ? null : input.createdBy,
    trashedRootId: input.trashedRootId ?? (input.trashedAt === undefined ? null : id),
  });
  await orm.insert(pageDocs).values({
    pageId: id,
    workspaceId: input.workspaceId,
    ydoc: Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())),
    updatedAt: FIXED_NOW,
  });
  return id;
}

/** Test-only: sets the body text and/or Yjs state of a seeded page's `page_docs` row. */
export async function seedPageDoc(
  orm: Orm,
  input: { pageId: PageId; bodyText?: string; ydoc?: Uint8Array; updatedAt?: Date },
): Promise<void> {
  const set: Partial<typeof pageDocs.$inferInsert> = {};
  if (input.bodyText !== undefined) set.bodyText = input.bodyText;
  if (input.ydoc !== undefined) set.ydoc = Buffer.from(input.ydoc);
  if (input.updatedAt !== undefined) set.updatedAt = input.updatedAt;
  if (Object.keys(set).length === 0) return;
  await orm.update(pageDocs).set(set).where(eq(pageDocs.pageId, input.pageId));
}

export function pagesPortForTests(db: Db): PagesPort {
  return createPagesPort(db);
}
