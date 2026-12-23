import { and, eq, isNotNull } from "drizzle-orm";
import * as Y from "yjs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { yDocToBlocks } from "../docs/blocks/convert.ts";
import { pageDocs } from "../docs/tables.ts";
import { createEmbedsTestEnv } from "../embeds/test-helpers.ts";
import { createPagesPort } from "../pages/access.ts";
import { pages } from "../pages/tables.ts";
import { seedPagesWorld } from "../pages/test-helpers.ts";
import { PAGE_TEMPLATES } from "./catalog/index.ts";
import { createPageTemplateService } from "./service.ts";

const db = getTestDb();
const env = createEmbedsTestEnv(db, { graceSeconds: 0, usePgBoss: false });

beforeAll(() => env.start());
afterAll(async () => {
  await env.stop();
  await closeTestDb();
});

it.each(PAGE_TEMPLATES.map((spec) => spec.id))("%s: the page owns its databases, and the orphan sweep takes none", async (templateId) => {
  const world = await seedPagesWorld(db);
  const service = createPageTemplateService({ write: env.write, db, access: env.access, pagesPort: createPagesPort(db), now: () => FIXED_NOW, newId, hooks: env.hooks });
  const ctx = { ...userCtx({ userId: world.ownerId, workspaceId: world.workspaceId }), now: FIXED_NOW };
  const { page } = await service.apply(ctx, { templateId, teamId: world.teamId, parentPageId: null, afterId: null });

  const [row] = await db.orm.select({ ydoc: pageDocs.ydoc }).from(pageDocs).where(eq(pageDocs.pageId, page.id));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, row?.ydoc ?? new Uint8Array());
  const pointers = yDocToBlocks(doc).flatMap((block) => (block.type === "databaseView" ? [{ collectionId: block.props.databaseId, viewId: block.props.viewId }] : []));
  await env.setBlocksAndDerive(world.workspaceId, page.id, pointers as Parameters<typeof env.setBlocksAndDerive>[2]);
  await env.runSweeps();

  const embeds = await env.getEmbeds(world.workspaceId, page.id);
  expect(embeds.map((embed) => embed.kind)).toEqual(pointers.map(() => "owned"));
  expect(pointers.length).toBeGreaterThan(0);
  expect(await db.orm.select().from(pages).where(and(eq(pages.workspaceId, world.workspaceId), isNotNull(pages.trashedAt)))).toEqual([]);
});
