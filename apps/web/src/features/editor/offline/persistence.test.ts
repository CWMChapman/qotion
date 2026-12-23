import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UserId, WorkspaceId } from "@tn/core/contracts";
import * as Y from "yjs";
import { DocRow, closeUserResources, openUserDb } from "../../../common/offline/db.ts";
import { getPending } from "../../../common/offline/pending.ts";
import { attachOfflinePersistence } from "./persistence.ts";

const userId = UserId.parse("01950000-0000-7000-8000-0000000000a1");
const workspaceId = WorkspaceId.parse("01950000-0000-7000-8000-000000000001");
const fixedNow = (): string => "2026-12-09T10:00:00.000Z";

afterEach(async () => {
  await closeUserResources(userId);
});

describe("attachOfflinePersistence", () => {
  it("uses docName tn:v1:<u>:<p> and writes the docs registry row with workspaceId", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p1";
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    expect(persistence.docName).toBe(`tn:v1:${userId}:${pageId}`);

    await persistence.whenLoaded;
    expect(persistence.hasLocalState()).toBe(false);

    const db = await openUserDb(userId);
    const row = DocRow.parse(await db.get("docs", pageId));
    expect(row).toEqual({
      v: 1,
      docName: `tn:v1:${userId}:${pageId}`,
      workspaceId,
      pending: false,
      updatedAt: fixedNow(),
    });
    doc.destroy();
  });

  it("persists an offline update across re-attaching on a fresh Y.Doc", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p2";
    const doc1 = new Y.Doc();
    const p1 = attachOfflinePersistence(doc1, { userId, workspaceId, pageId, now: fixedNow });
    await p1.whenLoaded;

    doc1.getText("body").insert(0, "hello offline");
    await p1.setPending(true);
    expect(p1.hasLocalState()).toBe(true);
    expect(getPending().docs).toBe(1);

    await p1.destroy();
    doc1.destroy();

    const doc2 = new Y.Doc();
    const p2 = attachOfflinePersistence(doc2, { userId, workspaceId, pageId, now: fixedNow });
    await p2.whenLoaded;

    expect(p2.hasLocalState()).toBe(true);
    expect(doc2.getText("body").toString()).toBe("hello offline");

    await p2.setPending(false);
    await p2.destroy();
    doc2.destroy();
  });

  it("closeUserResources(u) destroys the persistence", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p3";
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;

    await closeUserResources(userId);

    doc.getText("body").insert(0, "after close");
    doc.destroy();

    const freshDoc = new Y.Doc();
    const fresh = attachOfflinePersistence(freshDoc, { userId, workspaceId, pageId, now: fixedNow });
    await fresh.whenLoaded;
    expect(fresh.hasLocalState()).toBe(false);
    expect(freshDoc.getText("body").toString()).toBe("");
    freshDoc.destroy();
  });
});

describe("setPending connection reuse", () => {
  it("opens the user database once for many setPending calls, and the last call wins", async () => {
    const pageId = "01950000-0000-7000-8000-0000000000p9";
    const doc = new Y.Doc();
    const persistence = attachOfflinePersistence(doc, { userId, workspaceId, pageId, now: fixedNow });
    await persistence.whenLoaded;

    const open = vi.spyOn(indexedDB, "open");
    try {
      const writes: Promise<void>[] = [];
      for (let i = 0; i < 50; i += 1) writes.push(persistence.setPending(i % 2 === 0));
      writes.push(persistence.setPending(true), persistence.setPending(false));
      await Promise.all(writes);
      expect(open.mock.calls.filter(([name]) => name === `tn:v1:${userId}`)).toHaveLength(0);
    } finally {
      open.mockRestore();
    }
    const db = await openUserDb(userId);
    expect(DocRow.parse(await db.get("docs", pageId)).pending).toBe(false);
    await persistence.destroy();
    doc.destroy();
  });
});
