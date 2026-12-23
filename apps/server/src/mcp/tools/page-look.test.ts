import { CreatePagesInput, PageId, UpdatePageInput } from "@tn/core/contracts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { AppError } from "../../errors.ts";
import type { FetchRequest, FetchResponse } from "../../infra/fetch/port.ts";
import { pngBytes } from "../../modules/files/test-helpers.ts";
import { createDatabase } from "./create-database.ts";
import { createPagesTool } from "./create-pages.ts";
import { fetch } from "./fetch.ts";
import { updatePageTool } from "./update-page.ts";

// Page icon and cover: set through the page patch, read back by fetch.

const COVER = "https://images.example.com/cover.png";

afterAll(async () => {
  await closeTestDb();
});

describe("MCP page icon and cover", () => {
  it("accepts one emoji and an https cover, and refuses text icons and http covers", () => {
    const page = (look: Record<string, unknown>) => ({ parent: { private: true }, pages: [{ title: "P", ...look }] });
    for (const icon of ["\u{1F680}", "\u{1F44D}\u{1F3FD}", "\u{1F1EE}\u{1F1F3}", "1️⃣", "\u{1F468}‍\u{1F4BB}"]) {
      expect(CreatePagesInput.safeParse(page({ icon })).success, icon).toBe(true);
    }
    for (const icon of ["", "a", "ok \u{1F680}", "https://x.test/i.png", "\u{1F680}\u{1F680}\u{1F680}\u{1F680}\u{1F680}"]) {
      expect(CreatePagesInput.safeParse(page({ icon })).success, icon).toBe(false);
    }
    expect(CreatePagesInput.safeParse(page({ cover: { url: COVER } })).success).toBe(true);
    expect(CreatePagesInput.safeParse(page({ cover: { url: "http://x.test/c.png" } })).success).toBe(false);
    expect(UpdatePageInput.safeParse({ page_id: "01950000-0000-7000-8000-000000000030", icon: null, cover: null }).success).toBe(true);
  });

  it("create_pages sets icon and cover on pages and rows; fetch returns them", async () => {
    const t = await createMcpTestEnv();
    try {
      const db = await createDatabase.run(t.env, { parent: { team_id: t.teamId }, title: "Tasks", inline: false, properties: [] });
      const [page] = (await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Doc", icon: "\u{1F4D8}", cover: { url: COVER } }] })).pages;
      const [row] = (await createPagesTool.run(t.env, { parent: { database_id: db.id }, pages: [{ title: "Row", icon: "\u{1F41E}" }] })).pages;
      if (page === undefined || row === undefined) throw new Error("not created");

      expect(await fetch.run(t.env, { id: page.id })).toMatchObject({ icon: "\u{1F4D8}", cover: { kind: "link", url: COVER } });
      const fetchedRow = await fetch.run(t.env, { id: row.id });
      expect(fetchedRow).toMatchObject({ type: "row", icon: "\u{1F41E}" });
      expect(fetchedRow.cover).toBeUndefined();
    } finally {
      await t.close();
    }
  });

  it("update_page changes and removes icon and cover, keeping the title", async () => {
    const t = await createMcpTestEnv();
    try {
      const [page] = (await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Doc" }] })).pages;
      if (page === undefined) throw new Error("not created");
      expect((await fetch.run(t.env, { id: page.id })).icon).toBeUndefined();

      await updatePageTool.run(t.env, { page_id: page.id, icon: "✅", cover: { url: COVER } });
      expect(await fetch.run(t.env, { id: page.id })).toMatchObject({ title: "Doc", icon: "✅", cover: { kind: "link", url: COVER } });

      await updatePageTool.run(t.env, { page_id: page.id, icon: null, cover: null });
      const cleared = await fetch.run(t.env, { id: page.id });
      expect(cleared.icon).toBeUndefined();
      expect(cleared.cover).toBeUndefined();
      expect(cleared.title).toBe("Doc");
    } finally {
      await t.close();
    }
  });

  it("create_database sets the database page's icon and cover", async () => {
    const t = await createMcpTestEnv();
    try {
      const db = await createDatabase.run(t.env, {
        parent: { team_id: t.teamId },
        title: "Roadmap",
        inline: false,
        icon: "\u{1F5FA}️",
        cover: { url: COVER },
        properties: [],
      });
      expect(await fetch.run(t.env, { id: db.id })).toMatchObject({ type: "database", icon: "\u{1F5FA}️", cover: { kind: "link", url: COVER } });
    } finally {
      await t.close();
    }
  });
});

/** A fake image host: `cover.png` is a PNG, anything else 404s. */
async function coverHost() {
  const png = await pngBytes(6, 6);
  return {
    request: vi.fn(async (req: FetchRequest): Promise<FetchResponse> =>
      req.url.includes("cover.png") ? { status: 200, headers: { "content-type": "image/png" }, body: png } : { status: 404, headers: {}, body: new Uint8Array(0) },
    ),
  };
}

describe("MCP covers given as links, with a server that downloads images", () => {
  it("create_pages and create_database store the cover as the page's own file", async () => {
    const t = await createMcpTestEnv({ fetch: await coverHost() });
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const [page] = (await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Doc", cover: { url: COVER } }] })).pages;
      const stored = await t.env.services.page(ctx, PageId.parse(page?.id));
      expect(stored.cover).toMatchObject({ v: 1, kind: "file", fileId: expect.any(String) });
      expect(await fetch.run(t.env, { id: page?.id ?? "" })).toMatchObject({ cover: { kind: "file" } });

      const db = await createDatabase.run(t.env, { parent: { team_id: t.teamId }, title: "Roadmap", inline: false, cover: { url: COVER }, properties: [] });
      expect(db.warnings).toBeUndefined();
      expect((await t.env.services.page(ctx, PageId.parse(db.page_id))).cover).toMatchObject({ kind: "file" });
    } finally {
      await t.close();
    }
  });

  it("a cover that cannot be downloaded is skipped with a warning; the rest of the write happens", async () => {
    const t = await createMcpTestEnv({ fetch: await coverHost() });
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const gone = "https://images.example.com/gone.png?sig=1";
      const created = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Doc", icon: "✅", cover: { url: gone } }] });
      expect(created.warnings).toEqual(["Doc: cover images.example.com/gone.png not set (the host answered 404)"]);
      const id = PageId.parse(created.pages[0]?.id);
      expect(await t.env.services.page(ctx, id)).toMatchObject({ icon: "✅", cover: null });

      await updatePageTool.run(t.env, { page_id: id, cover: { url: COVER } });
      const updated = await updatePageTool.run(t.env, { page_id: id, title: "Doc 2", cover: { url: gone } });
      expect(updated.warnings).toEqual(["cover images.example.com/gone.png not set (the host answered 404)"]);
      expect(await t.env.services.page(ctx, id)).toMatchObject({ title: "Doc 2", cover: { kind: "file" } });

      const db = await createDatabase.run(t.env, { parent: { team_id: t.teamId }, title: "Roadmap", inline: false, cover: { url: gone }, properties: [] });
      expect(db.warnings).toEqual(["cover images.example.com/gone.png not set (the host answered 404)"]);
    } finally {
      await t.close();
    }
  });

  it("a server fault while storing the cover fails the write", async () => {
    const t = await createMcpTestEnv({ fetch: { request: async () => Promise.reject(new Error("socket hang up")) } });
    try {
      const run = createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Doc", cover: { url: COVER } }] });
      await expect(run).rejects.not.toBeInstanceOf(AppError);
    } finally {
      await t.close();
    }
  });
});
