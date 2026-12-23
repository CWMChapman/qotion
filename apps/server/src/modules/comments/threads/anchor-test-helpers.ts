// Test helper: a comments page whose stored body is a real Y doc.
import type { PageId } from "@tn/core/contracts";
import * as Y from "yjs";
import { seedPage, seedPageDoc } from "../../../../test/harness/content.ts";
import type { Db } from "../../../db/client.ts";
import { around } from "../anchors/test-doc.ts";
import type { seedCommentsWorld } from "./test-helpers.ts";

type World = Awaited<ReturnType<typeof seedCommentsWorld>>;

export async function saveDoc(db: Db, pageId: PageId, doc: Y.Doc): Promise<void> {
  await seedPageDoc(db.orm, { pageId, ydoc: Y.encodeStateAsUpdate(doc) });
}

export async function seedBody(db: Db, world: World, doc: Y.Doc): Promise<PageId> {
  const { workspaceId, teamId, ownerId } = world;
  const pageId = await seedPage(db.orm, { workspaceId, teamId, createdBy: ownerId });
  await saveDoc(db, pageId, doc);
  return pageId;
}

export const rangeInput = (doc: Y.Doc, blockId: string, quote: string) => ({
  v: 1 as const,
  kind: "range" as const,
  ...around(doc, blockId, quote),
  quote,
});
