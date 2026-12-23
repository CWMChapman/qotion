import { eq } from "drizzle-orm";
import * as Y from "yjs";
import { afterAll, describe, expect, it } from "vitest";
import { DOC_FRAGMENT, PageId } from "@tn/core/contracts";
import { seedPage } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { userCtx } from "../../workspaces/test-helpers.ts";
import { blocksToYDoc, yDocToBlocks } from "../docs/blocks/convert.ts";
import { connectClient, seedWorld, startHarness, type Client, type Harness } from "../docs/collab/test-helpers.ts";
import { pageDocs } from "../docs/tables.ts";
import { createTestPages } from "./test-helpers.ts";
import { pages } from "./tables.ts";

afterAll(async () => {
  await closeTestDb();
});

async function storedText(pageId: PageId): Promise<string> {
  const [row] = await getTestDb().orm.select({ ydoc: pageDocs.ydoc }).from(pageDocs).where(eq(pageDocs.pageId, pageId));
  const doc = new Y.Doc();
  if (row !== undefined) Y.applyUpdate(doc, row.ydoc);
  return doc.getXmlFragment(DOC_FRAGMENT).length === 0 ? "" : JSON.stringify(yDocToBlocks(doc));
}

async function type(h: Harness, client: Client, text: string): Promise<void> {
  await client.synced;
  // As an editor does: the block goes into the doc's one root group, which a loaded page already has.
  const group = client.doc.getXmlFragment(DOC_FRAGMENT).get(0);
  const source = blocksToYDoc([{ id: "b1", type: "paragraph", content: text }]).getXmlFragment(DOC_FRAGMENT).get(0);
  if (!(group instanceof Y.XmlElement) || !(source instanceof Y.XmlElement)) throw new Error("no root block group");
  group.insert(group.length, source.toArray().flatMap((node) => (node instanceof Y.XmlElement ? [node.clone()] : [])));
  await h.barrier(client);
}

describe("duplicate with unsaved edits", () => {
  it("stores and copies the unsaved edits of the page and its descendants, and of no other page", async () => {
    const h = await startHarness();
    try {
      const w = await seedWorld();
      const at = { workspaceId: w.workspaceId, teamId: w.teamId, createdBy: w.owner.id };
      const childId = await seedPage(getTestDb().orm, { ...at, parentPageId: w.pageId, title: "Child" });
      const otherId = await seedPage(getTestDb().orm, { ...at, title: "Other" });
      const open = (pageId: PageId) => connectClient(h, { cookie: h.signIn(w.owner), user: w.owner, pageId });
      await type(h, open(w.pageId), "typed just now");
      await type(h, open(childId), "typed in child");
      await type(h, open(otherId), "typed elsewhere");
      expect(await storedText(w.pageId)).not.toContain("typed just now");

      const { service } = createTestPages(getTestDb(), { flushDocs: h.collab.flushDocs });
      const ctx = userCtx({ userId: w.owner.id, workspaceId: w.workspaceId });
      const { page } = await service.duplicate(ctx, { pageId: w.pageId });

      expect(await storedText(page.id)).toContain("typed just now");
      const [childCopy] = await getTestDb().orm.select({ id: pages.id }).from(pages).where(eq(pages.parentPageId, page.id));
      expect(await storedText(PageId.parse(childCopy?.id))).toContain("typed in child");
      expect(await storedText(otherId)).not.toContain("typed elsewhere");
    } finally {
      await h.close();
    }
  });
});
