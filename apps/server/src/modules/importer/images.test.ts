import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageId, type NotionExport } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { createPageMarkdown } from "../content/index.ts";
import { seedWorkspace, userCtx } from "../workspaces/test-helpers.ts";
import type { Fetch } from "../../infra/fetch/port.ts";
import { loadFixtureExport } from "./sources/fixture.ts";
import { loadPageBlocks } from "./sources/notion-api/blocks.ts";
import type { NotionClient } from "./sources/notion-api/client.ts";
import { startImportHarness, type ImportHarness } from "./__parity__/harness.ts";
import { notionExternalId } from "./upsert/refs.ts";

const here = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_ROOT = join(here, "sources", "__fixtures__", "synthetic-image");
const NOTION_ROW = "11111111-1111-4111-8111-111111111111";

const db = getTestDb();
let h: ImportHarness;
let fixture: NotionExport;
let png: Buffer;

beforeAll(async () => {
  fixture = await loadFixtureExport({ rootDir: SYNTHETIC_ROOT });
  png = await readFile(join(SYNTHETIC_ROOT, "diagram.png"));
  const fetch: Fetch = {
    request: async () => ({ status: 200, headers: { "content-type": "image/png" }, body: new Uint8Array(png) }),
  };
  h = await startImportHarness({ fetch });
}, 120_000);

afterAll(async () => {
  await h.close();
  await closeTestDb();
});

describe("importer images", () => {
  it("downloads a Notion-hosted image, links an external one and keeps the unsupported row", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const report = await h.importer.run(ctx, {
      source: fixture,
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      dryRun: false,
      refreshBodies: false,
      refreshViews: false,
    });

    expect(report.rows.created).toBe(2);
    expect(report.files).toEqual({ downloaded: 1, linked: 1, failed: 0 });
    expect(report.unsupported).toContainEqual(
      expect.objectContaining({ kind: "property", name: "People", notionType: "people" }),
    );

    const rowRef = await h.externalRefs.find(ws.workspaceId, "row", notionExternalId(NOTION_ROW));
    expect(rowRef).not.toBeNull();
    const markdown = await createPageMarkdown({ db, pages: h.pages })(ctx, PageId.parse(rowRef!.targetId));
    expect(markdown).toContain("/api/v1/files/");
    expect(markdown).toContain("https://example.com/pic.png");
  }, 120_000);

  it("downloads an API-mode image block into the files store", async () => {
    const url = "https://prod-files-secure.s3.us-west-2.amazonaws.com/api/photo.jpg?X-Amz-Signature=x";
    const client = {
      getBlockChildren: async () => [{ id: "block-1", type: "image", has_children: false, image: { type: "file", file: { url } } }],
    } as unknown as NotionClient;
    const blocks = await loadPageBlocks(client, NOTION_ROW);
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const source: NotionExport = { ...fixture, source: "api", bodies: { [NOTION_ROW]: blocks } };
    const report = await h.importer.run(ctx, {
      source,
      workspaceId: ws.workspaceId,
      teamId: ws.teamId,
      dryRun: false,
      refreshBodies: false,
      refreshViews: false,
    });

    expect(report.files).toEqual({ downloaded: 1, linked: 0, failed: 0 });
    const rowRef = await h.externalRefs.find(ws.workspaceId, "row", notionExternalId(NOTION_ROW));
    const markdown = await createPageMarkdown({ db, pages: h.pages })(ctx, PageId.parse(rowRef!.targetId));
    expect(markdown).toContain("/api/v1/files/");
    expect(report.warnings.filter((w) => w.includes("no body file"))).toEqual([]);
  }, 120_000);

  it("warns for every fixture row that has no body file, on a dry run too", async () => {
    const ws = await seedWorkspace(db);
    const ctx = userCtx({ userId: ws.userId, workspaceId: ws.workspaceId });
    const missing = fixture.rows.filter((row) => fixture.bodies[row.id] === undefined);
    expect(missing).toHaveLength(1);
    for (const dryRun of [true, false]) {
      const report = await h.importer.run(ctx, {
        source: fixture,
        workspaceId: ws.workspaceId,
        teamId: ws.teamId,
        dryRun,
        refreshBodies: false,
        refreshViews: false,
      });
      expect(report.warnings.filter((w) => w.includes("no body file"))).toEqual([
        expect.stringContaining(`bodies/${missing[0]!.id}.md`),
      ]);
    }
  }, 120_000);
});
