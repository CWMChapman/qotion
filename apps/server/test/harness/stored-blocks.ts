import { eq } from "drizzle-orm";
import * as Y from "yjs";
import { yDocToBlocks } from "../../src/modules/content/docs/blocks/convert.ts";
import { pageDocs } from "../../src/modules/content/docs/tables.ts";
import { getTestDb } from "./db.ts";

/** The blocks of a page's body as they are in the database. */
export async function storedBlocks(pageId: string) {
  const [row] = await getTestDb().orm.select().from(pageDocs).where(eq(pageDocs.pageId, pageId));
  const doc = new Y.Doc();
  if (row !== undefined) Y.applyUpdate(doc, row.ydoc);
  return yDocToBlocks(doc);
}
