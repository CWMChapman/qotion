import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DOC_LIMITS, FileId, PageId, type WorkspaceId } from "@tn/core/contracts";
import { FIXED_NOW } from "../../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../../test/harness/db.ts";
import { seedCollection, seedRows } from "../../../../../test/harness/seed-database.ts";
import type { WriteTx } from "../../../../db/tx.ts";
import { newId } from "../../../../ids.ts";
import { blocksToYDoc } from "../blocks/convert.ts";
import { seedWorld } from "../collab/test-helpers.ts";
import { blocks as blocksTable, pageDocs } from "../tables.ts";
import { createDeriveBlocksHandler } from "./derive-blocks.ts";
import { createDeriveHooks } from "./hooks.ts";
import type { DeriveFilesPort } from "./ports.ts";

afterAll(async () => {
  await closeTestDb();
});

async function seedYDoc(workspaceId: WorkspaceId, pageId: PageId, doc: Y.Doc): Promise<void> {
  const ydoc = Buffer.from(Y.encodeStateAsUpdate(doc));
  await getTestDb()
    .orm.update(pageDocs)
    .set({ ydoc })
    .where(and(eq(pageDocs.workspaceId, workspaceId), eq(pageDocs.pageId, pageId)));
}

function makeFakeFiles(): {
  port: DeriveFilesPort;
  calls: Array<{ tx: WriteTx; workspaceId: WorkspaceId; pageId: PageId; fileIds: readonly FileId[] }>;
} {
  const calls: Array<{ tx: WriteTx; workspaceId: WorkspaceId; pageId: PageId; fileIds: readonly FileId[] }> = [];
  const port: DeriveFilesPort = {
    async setPageRefs(tx, input) {
      calls.push({ tx, ...input });
    },
  };
  return { port, calls };
}

describe("createDeriveBlocksHandler", () => {
  it("publishes a row notice once a database row is derived, and none for a plain page", async () => {
    const w = await seedWorld();
    const handle = { orm: getTestDb().orm, workspaceId: w.workspaceId };
    const { collection } = await seedCollection(handle, { teamId: w.teamId, createdBy: w.owner.id });
    const [rowId] = await seedRows(handle, collection, 1);
    if (rowId === undefined) throw new Error("no row seeded");
    const published: unknown[] = [];
    const derive = createDeriveBlocksHandler({ db: getTestDb(), files: makeFakeFiles().port, now: () => FIXED_NOW, bus: { publish: (m) => void published.push(m) } });

    const body = blocksToYDoc([{ id: "p1", type: "paragraph", content: [{ type: "text", text: "On the card", styles: {} }] }]);
    await seedYDoc(w.workspaceId, w.pageId, body);
    await seedYDoc(w.workspaceId, PageId.parse(rowId), body);

    await derive({ v: 1, workspaceId: w.workspaceId, pageId: w.pageId });
    await derive({ v: 1, workspaceId: w.workspaceId, pageId: PageId.parse(rowId) });
    // The same body again leaves the preview as it was: nothing more to tell anyone.
    await derive({ v: 1, workspaceId: w.workspaceId, pageId: PageId.parse(rowId) });

    expect(published).toEqual([{ kind: "notice", notice: "row.derived", workspaceId: w.workspaceId, teamId: w.teamId, collectionId: collection, rowId }]);
  });

  it("derives blocks rows, body_text, and calls setPageRefs with file id in the same tx", async () => {
    const w = await seedWorld();
    const fileId = FileId.parse(newId());
    const doc = blocksToYDoc([
      {
        id: "b1",
        type: "paragraph",
        content: [{ type: "text", text: "Hello derived world", styles: {} }],
      },
      {
        id: "b2",
        type: "image",
        props: { url: `/api/v1/files/${fileId}`, caption: "Cover photo" },
      },
    ]);
    await seedYDoc(w.workspaceId, w.pageId, doc);

    const fakeFiles = makeFakeFiles();
    const hooks = createDeriveHooks();
    const hookEvents: Array<{ tx: WriteTx; pageId: PageId; count: number }> = [];
    hooks.onBodyDerived((tx, payload) => {
      hookEvents.push({ tx, pageId: payload.pageId, count: payload.blocks.length });
    });

    const derive = createDeriveBlocksHandler({
      db: getTestDb(),
      files: fakeFiles.port,
      now: () => FIXED_NOW,
      hooks,
    });

    await derive({ v: 1, workspaceId: w.workspaceId, pageId: w.pageId });

    const blockRows = await getTestDb()
      .orm.select()
      .from(blocksTable)
      .where(and(eq(blocksTable.workspaceId, w.workspaceId), eq(blocksTable.pageId, w.pageId)));
    expect(blockRows).toHaveLength(2);
    expect(blockRows.map((r) => r.type).sort()).toEqual(["image", "paragraph"]);

    const [docRow] = await getTestDb()
      .orm.select({ bodyText: pageDocs.bodyText, preview: pageDocs.preview })
      .from(pageDocs)
      .where(eq(pageDocs.pageId, w.pageId));
    expect(docRow?.bodyText).toBe("Hello derived world\nCover photo");
    expect(docRow?.preview).toEqual({ v: 1, kind: "text", lines: [{ type: "text", text: "Hello derived world" }] });

    expect(fakeFiles.calls).toHaveLength(1);
    expect(fakeFiles.calls[0]?.fileIds).toEqual([fileId]);
    expect(hookEvents).toHaveLength(1);
    expect(hookEvents[0]?.tx).toBe(fakeFiles.calls[0]?.tx);
  });

  it("projects a mention as the member's name, and as @someone for anyone else, never as an id", async () => {
    const w = await seedWorld();
    const outsider = newId();
    const doc = blocksToYDoc([
      { id: "m1", type: "paragraph", content: [{ type: "mention", props: { userId: w.member.id } }, " ping"] },
      { id: "m2", type: "paragraph", content: [{ type: "mention", props: { userId: outsider } }] },
    ]);
    await seedYDoc(w.workspaceId, w.pageId, doc);

    const derive = createDeriveBlocksHandler({ db: getTestDb(), files: makeFakeFiles().port, now: () => FIXED_NOW });
    await derive({ v: 1, workspaceId: w.workspaceId, pageId: w.pageId });

    const [docRow] = await getTestDb().orm.select({ bodyText: pageDocs.bodyText }).from(pageDocs).where(eq(pageDocs.pageId, w.pageId));
    expect(docRow?.bodyText).toBe("@Bea Member ping\n@someone");
  });

  it("drops invalid blocks and logs them while keeping valid blocks", async () => {
    const w = await seedWorld();
    const doc = blocksToYDoc([
      {
        id: "valid-p",
        type: "paragraph",
        content: [{ type: "text", text: "Keep me", styles: {} }],
      },
      {
        id: "bad-img",
        type: "image",
        props: { url: "javascript:alert(1)", caption: "bad" },
      },
    ]);
    await seedYDoc(w.workspaceId, w.pageId, doc);

    const logs: Array<{ msg: string; meta: Record<string, unknown> }> = [];
    const fakeFiles = makeFakeFiles();
    const derive = createDeriveBlocksHandler({
      db: getTestDb(),
      files: fakeFiles.port,
      now: () => FIXED_NOW,
      log: (msg, meta) => logs.push({ msg, meta }),
    });

    await derive({ v: 1, workspaceId: w.workspaceId, pageId: w.pageId });

    const blockRows = await getTestDb()
      .orm.select()
      .from(blocksTable)
      .where(eq(blocksTable.pageId, w.pageId));
    expect(blockRows).toHaveLength(1);
    expect(blockRows[0]?.id).toBe("valid-p");
    expect(logs.some((l) => l.msg.includes("dropped invalid block"))).toBe(true);
  });

  it("skips and logs when document depth exceeds 50", async () => {
    const w = await seedWorld();
    let nested: Parameters<typeof blocksToYDoc>[0][number] = {
      id: `deep-${DOC_LIMITS.maxDepth}`,
      type: "paragraph",
      content: [{ type: "text", text: "leaf", styles: {} }],
      children: [],
    };
    for (let i = DOC_LIMITS.maxDepth - 1; i >= 0; i -= 1) {
      nested = {
        id: `deep-${i}`,
        type: "paragraph",
        content: [{ type: "text", text: `level-${i}`, styles: {} }],
        children: [nested],
      };
    }
    const doc = blocksToYDoc([nested]);
    await seedYDoc(w.workspaceId, w.pageId, doc);

    const logs: Array<{ msg: string; meta: Record<string, unknown> }> = [];
    const fakeFiles = makeFakeFiles();
    const derive = createDeriveBlocksHandler({
      db: getTestDb(),
      files: fakeFiles.port,
      now: () => FIXED_NOW,
      log: (msg, meta) => logs.push({ msg, meta }),
    });

    await derive({ v: 1, workspaceId: w.workspaceId, pageId: w.pageId });

    const blockRows = await getTestDb()
      .orm.select()
      .from(blocksTable)
      .where(eq(blocksTable.pageId, w.pageId));
    expect(blockRows).toHaveLength(0);
    expect(fakeFiles.calls).toHaveLength(0);
    expect(logs.some((l) => l.meta.reason === "too-deep")).toBe(true);
  });

  it("rolls back blocks and body_text if an onBodyDerived handler throws", async () => {
    const w = await seedWorld();
    const doc = blocksToYDoc([
      {
        id: "b-rollback",
        type: "paragraph",
        content: [{ type: "text", text: "Should roll back", styles: {} }],
      },
    ]);
    await seedYDoc(w.workspaceId, w.pageId, doc);

    const fakeFiles = makeFakeFiles();
    const hooks = createDeriveHooks();
    hooks.onBodyDerived(() => {
      throw new Error("downstream failure");
    });

    const derive = createDeriveBlocksHandler({
      db: getTestDb(),
      files: fakeFiles.port,
      now: () => FIXED_NOW,
      hooks,
    });

    await expect(derive({ v: 1, workspaceId: w.workspaceId, pageId: w.pageId })).rejects.toThrow("downstream failure");

    const blockRows = await getTestDb()
      .orm.select()
      .from(blocksTable)
      .where(eq(blocksTable.pageId, w.pageId));
    expect(blockRows).toHaveLength(0);

    const [docRow] = await getTestDb()
      .orm.select({ bodyText: pageDocs.bodyText })
      .from(pageDocs)
      .where(eq(pageDocs.pageId, w.pageId));
    expect(docRow?.bodyText).toBe("");
  });
});
