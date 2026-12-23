import { PageId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb } from "../../../test/harness/db.ts";
import { createMcpTestEnv } from "../../../test/harness/mcp.ts";
import { createPagesTool } from "./create-pages.ts";

afterAll(async () => {
  await closeTestDb();
});

async function pageCount(t: Awaited<ReturnType<typeof createMcpTestEnv>>): Promise<number> {
  const ctx = await t.env.ctxFor(t.workspace.id);
  const listed = await t.env.services.listPages(ctx, { teamId: t.teamId, limit: 100 });
  return listed.pages.length;
}

describe("MCP create_pages idempotency", () => {
  it("the same batch twice with idempotency keys returns the same ids and creates nothing twice", async () => {
    const t = await createMcpTestEnv();
    try {
      const input = {
        parent: { team_id: t.teamId },
        pages: [
          { title: "Alpha", content: "Alpha body", idempotency_key: "batch-1" },
          { title: "Beta", content: "Beta body", idempotency_key: "batch-2" },
        ],
      };
      const first = await createPagesTool.run(t.env, input);
      const second = await createPagesTool.run(t.env, input);
      expect(second.pages.map((p) => p.id)).toEqual(first.pages.map((p) => p.id));
      expect(await pageCount(t)).toBe(2);
    } finally {
      await t.close();
    }
  });

  it("a retry after a partial failure creates only the pages that were missing", async () => {
    const t = await createMcpTestEnv();
    try {
      const bad = await createPagesTool
        .run(t.env, {
          parent: { team_id: t.teamId },
          pages: [
            { title: "Kept", idempotency_key: "partial-1" },
            { title: "Bad", properties: { Status: "Done" }, idempotency_key: "partial-2" },
          ],
        })
        .catch((err: unknown) => err);
      expect(bad).toMatchObject({ code: "VALIDATION_FAILED", details: { created: [expect.any(String)] } });
      expect(await pageCount(t)).toBe(1);

      const retry = await createPagesTool.run(t.env, {
        parent: { team_id: t.teamId },
        pages: [
          { title: "Kept", idempotency_key: "partial-1" },
          { title: "Fixed", idempotency_key: "partial-2" },
        ],
      });
      expect(retry.pages).toHaveLength(2);
      expect(await pageCount(t)).toBe(2);
    } finally {
      await t.close();
    }
  });

  it("keeps a user edit made between retries", async () => {
    const t = await createMcpTestEnv();
    try {
      const input = {
        parent: { team_id: t.teamId },
        pages: [{ title: "Edited", content: "from the agent", idempotency_key: "edit-1" }],
      };
      const first = await createPagesTool.run(t.env, input);
      const pageId = first.pages[0]?.id;
      if (pageId === undefined) throw new Error("page not created");

      const ctx = await t.env.ctxFor(t.workspace.id);
      await t.env.services.writeMarkdown(ctx, PageId.parse(pageId), "edited by a person", { mode: "replace" });

      await createPagesTool.run(t.env, input);
      expect(await t.env.services.pageMarkdown(ctx, PageId.parse(pageId))).toContain("edited by a person");
      expect(await pageCount(t)).toBe(1);
    } finally {
      await t.close();
    }
  });

  it("two concurrent identical calls create one page", async () => {
    const t = await createMcpTestEnv();
    try {
      const input = {
        parent: { team_id: t.teamId },
        pages: [{ title: "Race", idempotency_key: "race-1" }],
      };
      const [a, b] = await Promise.all([createPagesTool.run(t.env, input), createPagesTool.run(t.env, input)]);
      expect(a.pages[0]?.id).toBe(b.pages[0]?.id);
      expect(await pageCount(t)).toBe(1);
    } finally {
      await t.close();
    }
  });

  it("rejects the same key twice in one call before writing anything", async () => {
    const t = await createMcpTestEnv();
    try {
      await expect(
        createPagesTool.run(t.env, {
          parent: { team_id: t.teamId },
          pages: [
            { title: "One", idempotency_key: "dupe" },
            { title: "Two", idempotency_key: "dupe" },
          ],
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
      expect(await pageCount(t)).toBe(0);
    } finally {
      await t.close();
    }
  });
});
