import { PageId } from "@tn/core/contracts";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import type { Fetch, FetchRequest, FetchResponse } from "../../infra/fetch/port.ts";
import { createSafeFetch } from "../../infra/fetch/safe.ts";
import { pngBytes } from "../../modules/files/test-helpers.ts";
import { files } from "../../modules/files/tables.ts";
import { createPagesTool } from "./create-pages.ts";
import { updatePageTool } from "./update-page.ts";

afterAll(async () => {
  await closeTestDb();
});

const S3 = "https://prod-files-secure.s3.us-west-2.amazonaws.com/ws/abc/chart.png?X-Amz-Signature=sig";
const FILE_URL = /\/api\/v1\/files\/[0-9a-f-]{36}/g;

/** A fake image host: `chart.png` is a PNG, `page.html` is HTML dressed as an image, anything else 404s. */
async function fakeHost() {
  const png = await pngBytes(6, 6);
  const request = vi.fn(async (req: FetchRequest): Promise<FetchResponse> => {
    if (req.url.includes("chart.png")) return { status: 200, headers: { "content-type": "image/png" }, body: png };
    if (req.url.includes("page.html")) return { status: 200, headers: { "content-type": "image/png" }, body: Buffer.from("<html></html>") };
    return { status: 404, headers: {}, body: new Uint8Array(0) };
  });
  const host: Fetch & { request: typeof request } = { request };
  return host;
}

describe("MCP page content with image URLs", () => {
  it("create_pages stores an https image as the page's file and inserts a real image block; failures stay links with warnings", async () => {
    const host = await fakeHost();
    const t = await createMcpTestEnv({ fetch: host });
    try {
      const content = `Intro\n\n![Chart](${S3})\n\n![Bad](https://img.example.com/page.html)\n\n<image source="https://img.example.com/gone.png">Gone</image>`;
      const res = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Report", content }] });
      const id = PageId.parse(res.pages[0]?.id);
      expect(res.warnings).toEqual([
        "Report: image img.example.com/page.html not imported (the URL is not an image); kept as a link",
        "Report: image img.example.com/gone.png not imported (the host answered 404); kept as a link",
      ]);
      const stored = await t.db.orm.select().from(files).where(eq(files.pageId, id));
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ name: "chart.png", sniffedMime: "image/png", status: "ready", workspaceId: t.workspace.id });

      const ctx = await t.env.ctxFor(t.workspace.id);
      const md = await t.env.services.pageMarkdown(ctx, id);
      expect(md.match(FILE_URL)).toEqual([`/api/v1/files/${stored[0]?.id}`]);
      // The alt text is the image caption, and the export writes it back (BlockNote's HTML figure form).
      expect(md).toContain('<img src="/api/v1/files/');
      expect(md).toContain("<figcaption>Chart</figcaption>");
      expect(md).toContain("[Bad](https://img.example.com/page.html)");
      expect(md).not.toContain("prod-files-secure");
    } finally {
      await t.close();
    }
  });

  it("imports a <file> attachment as a stored file block and exports the tag back; failures stay links", async () => {
    const pdf = Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF");
    const request = vi.fn(async (req: FetchRequest): Promise<FetchResponse> => {
      if (req.url.includes("report.pdf")) return { status: 200, headers: { "content-type": "application/pdf" }, body: pdf };
      return { status: 404, headers: {}, body: new Uint8Array(0) };
    });
    const t = await createMcpTestEnv({ fetch: { request } });
    try {
      const content = `Report\n\n<file source="https://files.example.test/report.pdf">Quarterly report</file>\n\n<pdf source="https://files.example.test/gone.pdf">Gone</pdf>`;
      const res = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Report", content }] });
      const id = PageId.parse(res.pages[0]?.id);
      expect(res.warnings).toEqual([
        "Report: attachment files.example.test/gone.pdf not imported (the host answered 404); kept as a link",
      ]);
      const stored = await t.db.orm.select().from(files).where(eq(files.pageId, id));
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ name: "Quarterly report", sniffedMime: "application/pdf", status: "ready" });

      const ctx = await t.env.ctxFor(t.workspace.id);
      const md = await t.env.services.pageMarkdown(ctx, id);
      expect(md).toContain(`<file source="/api/v1/files/${stored[0]?.id}">Quarterly report</file>`);
      expect(md).toContain("[Gone](https://files.example.test/gone.pdf)");
    } finally {
      await t.close();
    }
  });

  it("update_page imports a Notion <image> tag; a private address is refused by the real guarded fetch", async () => {
    const transport = vi.fn();
    const t = await createMcpTestEnv({ fetch: createSafeFetch({ resolve: async () => ["10.0.0.5"], transport, userAgent: "test" }) });
    try {
      const created = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Doc" }] });
      const id = PageId.parse(created.pages[0]?.id);
      const markdown = '<image source="https://intranet.example.com/a.png">Secret</image>';
      const res = await updatePageTool.run(t.env, { page_id: id, content: { mode: "replace", markdown } });
      expect(res.warnings).toEqual([
        "image intranet.example.com/a.png not imported (the image could not be downloaded); kept as a link",
      ]);
      expect(transport).not.toHaveBeenCalled();
      const md = await t.env.services.pageMarkdown(await t.env.ctxFor(t.workspace.id), id);
      expect(md).toContain("[Secret](https://intranet.example.com/a.png)");
    } finally {
      await t.close();
    }
  });

  it("update_page with a stored image keeps the output shape (no warnings key)", async () => {
    const host = await fakeHost();
    const t = await createMcpTestEnv({ fetch: host });
    try {
      const created = await createPagesTool.run(t.env, { parent: { team_id: t.teamId }, pages: [{ title: "Doc" }] });
      const id = PageId.parse(created.pages[0]?.id);
      const res = await updatePageTool.run(t.env, { page_id: id, content: { mode: "append", markdown: `<image source="${S3}">Chart</image>` } });
      expect(res).not.toHaveProperty("warnings");
      const md = await t.env.services.pageMarkdown(await t.env.ctxFor(t.workspace.id), id);
      expect(md.match(FILE_URL)).toHaveLength(1);
      expect(host.request).toHaveBeenCalledTimes(1);
    } finally {
      await t.close();
    }
  });
});
