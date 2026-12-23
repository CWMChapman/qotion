import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { CollectionId, parseNotionExport, PropertyId, type FilesValue, type NotionExport } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import type { Fetch } from "../../../infra/fetch/port.ts";
import { files } from "../../files/tables.ts";
import { seedWorkspace, userCtx } from "../../workspaces/test-helpers.ts";
import { startImportHarness, type ImportHarness } from "../__parity__/harness.ts";
import { notionExternalId } from "./refs.ts";

const HOSTED = "https://prod-files-secure.s3.us-west-2.amazonaws.com/ws/file-1/brief.pdf";
const LINK = "https://example.com/spec.pdf";

const downloads: string[] = [];
const fetch: Fetch = {
  request: async (req) => {
    downloads.push(req.url);
    return { status: 200, headers: { "content-type": "application/pdf" }, body: Buffer.from("%PDF-1.4\n%%EOF\n") };
  },
};

const source: NotionExport = parseNotionExport({
  v: 1,
  source: "fixture",
  database: { id: "db-files", title: "Docs" },
  properties: [
    { name: "Name", type: "title", notionType: "title" },
    { name: "Attachments", type: "files", notionType: "files" },
  ],
  views: [],
  rows: [
    {
      id: "row-1",
      createdTime: "2026-01-01T00:00:00Z",
      lastEditedTime: "2026-02-03T00:00:00Z",
      props: {
        Name: { type: "rich_text", spans: [{ text: "One" }] },
        Attachments: { type: "files", files: [{ url: `${HOSTED}?sig=1`, name: "Brief.pdf" }, { url: LINK, name: "Spec" }] },
      },
    },
  ],
  bodies: {},
});

let h: ImportHarness;

beforeAll(async () => {
  h = await startImportHarness({ fetch });
}, 120_000);

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

describe("importing files properties", () => {
  it("downloads hosted files into the row's page, keeps links, and re-imports without downloading again", async () => {
    const ws = await seedWorkspace(getTestDb());
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const run = (refreshBodies: boolean) =>
      h.importer.run(ctx, { source, workspaceId: ws.workspaceId, teamId: ws.teamId, dryRun: false, refreshBodies, refreshViews: false });

    expect((await run(false)).files).toEqual({ downloaded: 1, linked: 1, failed: 0 });
    const ref = await h.externalRefs.find(ws.workspaceId, "collection", notionExternalId(source.database.id));
    const read = async () => (await h.rows.list(ctx, { collectionId: CollectionId.parse(ref!.targetId), limit: 10 })).rows[0]!;
    const row = await read();
    expect(row.updatedAt).toBe("2026-02-03T00:00:00.000Z");
    expect(Object.values(row.props)).toContainEqual([
      { kind: "file", fileId: expect.any(String), name: "Brief.pdf" },
      { kind: "link", url: LINK, name: "Spec" },
    ]);

    await run(true);
    expect(downloads).toHaveLength(1);
    expect((await read()).version).toBe(row.version);

    // The user removes the file and GC collects it: a refresh downloads it again instead of failing.
    const [propertyId, value] = Object.entries(row.props).find(([, v]) => Array.isArray(v) && v.some((i) => "kind" in i))!;
    const stored = (value as FilesValue).find((i) => i.kind === "file")!;
    await h.rows.patch(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId, clientMutationId: "remove-file" }), {
      rowId: row.id,
      props: { [PropertyId.parse(propertyId)]: [] },
    });
    await getTestDb().orm.update(files).set({ status: "deleted" }).where(eq(files.id, stored.fileId));
    expect((await run(true)).files).toEqual({ downloaded: 1, linked: 1, failed: 0 });
    expect(downloads).toHaveLength(2);
  }, 120_000);
});
