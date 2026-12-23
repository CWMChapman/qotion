import { CommentId, PageId, ThreadId, UserId, WorkspaceId } from "@tn/core/contracts";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { closeTestDb } from "../../test/harness/db.ts";
import { createMcpTestEnv } from "../../test/harness/mcp.ts";
import type { ServiceCtx } from "../db/ctx.ts";
import { activity } from "../db/tables.ts";
import { AppError } from "../errors.ts";
import { seedTeam } from "../modules/workspaces/test-helpers.ts";
import { createMcpServices, type McpServiceDeps } from "./services.ts";

afterAll(async () => {
  await closeTestDb();
});

describe("createMcpServices", () => {
  it("creates a page in a team, writes Markdown, exports it, and finds it via search", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { id } = await t.env.services.createPage(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Quarterly Roadmap",
      });

      const fetched = await t.env.services.page(ctx, id);
      expect(fetched).toEqual({
        id,
        title: "Quarterly Roadmap",
        teamId: t.teamId,
        collectionId: null,
        properties: {},
        icon: null,
        cover: null,
      });

      await t.env.services.writeMarkdown(ctx, id, "# Hi\n\n- a", { mode: "replace" });
      const md = await t.env.services.pageMarkdown(ctx, id);
      expect(md).toMatch(/[-*] a/);

      const hits = await t.env.services.search(ctx, { query: "Quarterly", limit: 10 });
      expect(hits.some((h) => h.id === id && h.title === "Quarterly Roadmap")).toBe(true);
    } finally {
      await t.close();
    }
  });

  it("locates a database as kind=database and a row as kind=page with collectionId", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const dbCreated = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Tasks",
        inline: false,
        properties: [],
      });

      expect(await t.env.services.rows(ctx, dbCreated.collectionId)).toEqual([]);

      const locatedDb = (await t.env.resolve(dbCreated.collectionId)).located;
      expect(locatedDb).toEqual({
        kind: "database",
        workspaceId: t.workspace.id,
        collectionId: dbCreated.collectionId,
        pageId: dbCreated.pageId,
      });

      const row = await t.env.services.createPage(ctx, {
        parent: { type: "collection", collectionId: dbCreated.collectionId },
        title: "Ship MCP",
      });

      const locatedRow = (await t.env.resolve(row.id)).located;
      expect(locatedRow).toEqual({
        kind: "page",
        workspaceId: t.workspace.id,
        pageId: row.id,
        collectionId: dbCreated.collectionId,
      });
    } finally {
      await t.close();
    }
  });

  it("rejects clashing property names before the database is created", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const create = (names: string[]) =>
        t.env.services.createDatabase(ctx, {
          parent: { type: "team", teamId: t.teamId },
          title: "Clash",
          inline: false,
          properties: names.map((name) => ({ name, type: "text" as const, config: {} })),
        });
      const before = await t.db.orm.select({ id: activity.id }).from(activity).where(eq(activity.workspaceId, t.workspace.id));

      for (const names of [["name"], ["Owner", "owner "]]) {
        await expect(create(names)).rejects.toMatchObject({ code: "VALIDATION_FAILED", details: { reason: "DUPLICATE_NAME" } });
      }

      const after = await t.db.orm.select({ id: activity.id }).from(activity).where(eq(activity.workspaceId, t.workspace.id));
      expect(after).toHaveLength(before.length);
    } finally {
      await t.close();
    }
  });

  it("applies schema ops in order and rejects stale property versions", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const { collectionId } = await t.env.services.createDatabase(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Bugs",
        inline: false,
        properties: [],
      });

      await t.env.services.applySchemaOp(ctx, collectionId, {
        op: "add",
        name: "Severity",
        type: "text",
        config: {},
      });

      const afterAdd = await t.env.services.collection(ctx, collectionId);
      const added = afterAdd.properties.find((p) => p.def.name === "Severity");
      expect(added).toBeDefined();
      if (added === undefined) throw new Error("expected added property");

      await t.env.services.applySchemaOp(ctx, collectionId, {
        op: "rename",
        propertyId: added.def.id,
        version: added.version,
        name: "Priority",
      });

      const afterRename = await t.env.services.collection(ctx, collectionId);
      const renamed = afterRename.properties.find((p) => p.def.id === added.def.id);
      expect(renamed?.def.name).toBe("Priority");

      await expect(
        t.env.services.applySchemaOp(ctx, collectionId, {
          op: "rename",
          propertyId: added.def.id,
          version: added.version,
          name: "Stale",
        }),
      ).rejects.toMatchObject({ code: "STALE_VERSION" } satisfies Partial<AppError>);
    } finally {
      await t.close();
    }
  });

  it("mints distinct clientMutationId per write under one tool ctx", async () => {
    const t = await createMcpTestEnv();
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      const first = await t.env.services.createPage(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "First",
      });
      const second = await t.env.services.createPage(ctx, {
        parent: { type: "team", teamId: t.teamId },
        title: "Second",
      });

      const rows = await t.db.orm
        .select({ targetId: activity.targetId, clientMutationId: activity.clientMutationId })
        .from(activity)
        .where(and(eq(activity.workspaceId, t.workspace.id), inArray(activity.targetId, [first.id, second.id])));

      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.clientMutationId)).size).toBe(2);
    } finally {
      await t.close();
    }
  });

  it("denies write operations for a read-scope agent ctx", async () => {
    const t = await createMcpTestEnv({ scope: "read" });
    try {
      const ctx = await t.env.ctxFor(t.workspace.id);
      await expect(
        t.env.services.createPage(ctx, {
          parent: { type: "team", teamId: t.teamId },
          title: "Should fail",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<AppError>);
    } finally {
      await t.close();
    }
  });

  it("omits private teams the user is not in and returns only userId + name in memberNames", async () => {
    const t = await createMcpTestEnv();
    try {
      const privateTeamId = await seedTeam(t.db, {
        workspaceId: t.workspace.id,
        name: "Secret Team",
        visibility: "private",
      });
      const ctx = await t.env.ctxFor(t.workspace.id);

      const ws = await t.env.services.workspace(ctx);
      expect(ws.teams.some((team) => team.id === t.teamId)).toBe(true);
      expect(ws.teams.some((team) => team.id === privateTeamId)).toBe(false);

      const members = await t.env.services.memberNames(ctx);
      expect(members).toEqual([{ userId: t.user.id, name: t.user.name }]);
      expect(Object.keys(members[0] ?? {}).sort()).toEqual(["name", "userId"]);
    } finally {
      await t.close();
    }
  });
});

describe("createMcpServices comment methods (unit)", () => {
  const WS_ID = WorkspaceId.parse("01950000-0000-7000-8000-00000000000a");
  const USER_A = UserId.parse("01950000-0000-7000-8000-000000000001");
  const USER_FOREIGN = UserId.parse("01950000-0000-7000-8000-000000000002");
  const PAGE_ID = PageId.parse("01950000-0000-7000-8000-000000000030");
  const THREAD_ID = ThreadId.parse("01950000-0000-7000-8000-000000000a01");
  const COMMENT_ID = CommentId.parse("01950000-0000-7000-8000-000000000a02");
  const NOW = new Date("2026-12-09T11:00:00.000Z");

  function makeUnitCtx(): ServiceCtx {
    return {
      actor: { kind: "agent", userId: USER_A, clientId: "pat:t", scope: "read_write" },
      accountIndex: null,
      sessionId: null,
      workspaceId: WS_ID,
      requestId: "req-1",
      clientMutationId: "init-mut",
      now: NOW,
    };
  }

  function makeUnitDeps(comments: NonNullable<McpServiceDeps["comments"]>) {
    let seq = 0;
    const unused = () => {
      throw new Error("unused dep");
    };
    return createMcpServices({
      newId: () => `mut-${++seq}`,
      workspaces: { get: unused },
      directory: { names: async () => [{ userId: USER_A, name: "Ada" }] },
      search: { search: unused },
      pages: { get: unused, create: unused, patch: unused, move: unused, trash: unused, restore: unused },
      pageMarkdown: unused,
      collections: { create: unused, get: unused },
      rows: { list: unused, create: unused, patch: unused },
      properties: { create: unused, update: unused, remove: unused },
      views: { create: unused, update: unused },
      docWriter: { applyMarkdown: unused, placeDatabaseBlock: unused },
      comments,
    });
  }

  it("maps getComments to listThreads + directory.names and omits unknown mentionNames", async () => {
    const listThreads = vi.fn(async () => ({
      threads: [
        {
          id: THREAD_ID,
          pageId: PAGE_ID,
          blockId: null,
          anchor: { v: 1 as const, kind: "page" as const },
          lastActivityAt: NOW.toISOString(),
          createdBy: USER_A,
          createdAt: NOW.toISOString(),
          resolvedAt: null,
          resolvedBy: null,
          version: 0,
          comments: [
            {
              id: COMMENT_ID,
              threadId: THREAD_ID,
              author: { kind: "user" as const, id: USER_FOREIGN, clientId: null },
              body: {
                v: 1 as const,
                spans: [
                  { type: "mention" as const, userId: USER_A },
                  { type: "mention" as const, userId: USER_FOREIGN },
                ],
              },
              createdAt: NOW.toISOString(),
              editedAt: null,
              deletedAt: null,
              version: 0,
            },
          ],
        },
      ],
    }));

    const services = makeUnitDeps({
      listThreads,
      assertCanComment: vi.fn(),
      createThread: vi.fn(),
      reply: vi.fn(),
    });

    const out = await services.getComments(makeUnitCtx(), { pageId: PAGE_ID, includeResolved: true });
    expect(listThreads).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: WS_ID }), {
      pageId: PAGE_ID,
      includeResolved: true,
    });
    expect(out.mentionNames).toEqual({ [USER_A]: "Ada" });
    expect(out.threads[0]?.comments[0]?.authorName).toBe("@unknown");
  });

  it("maps createComment to createThread or reply(expectedPageId) with distinct clientMutationIds", async () => {
    const mutationIds: string[] = [];
    const createThread = vi.fn(async (ctx: ServiceCtx) => {
      mutationIds.push(ctx.clientMutationId);
      return {
        thread: {
          id: THREAD_ID,
          pageId: PAGE_ID,
          blockId: "b1",
          anchor: { v: 1 as const, kind: "block" as const, blockId: "b1" },
          lastActivityAt: NOW.toISOString(),
          createdBy: USER_A,
          createdAt: NOW.toISOString(),
          resolvedAt: null,
          resolvedBy: null,
          version: 0,
          comments: [
            {
              id: COMMENT_ID,
              threadId: THREAD_ID,
              author: { kind: "agent" as const, id: USER_A, clientId: "pat:t" },
              body: { v: 1 as const, spans: [{ type: "text" as const, text: "hi" }] },
              createdAt: NOW.toISOString(),
              editedAt: null,
              deletedAt: null,
              version: 0,
            },
          ],
        },
      };
    });
    const reply = vi.fn(async (ctx: ServiceCtx) => {
      mutationIds.push(ctx.clientMutationId);
      return {
        comment: {
          id: COMMENT_ID,
          threadId: THREAD_ID,
          author: { kind: "agent" as const, id: USER_A, clientId: "pat:t" },
          body: { v: 1 as const, spans: [{ type: "text" as const, text: "reply" }] },
          createdAt: NOW.toISOString(),
          editedAt: null,
          deletedAt: null,
          version: 0,
        },
      };
    });

    const services = makeUnitDeps({ listThreads: vi.fn(), assertCanComment: vi.fn(), createThread, reply });
    const ctx = makeUnitCtx();

    const first = await services.createComment(ctx, {
      pageId: PAGE_ID,
      blockId: "b1",
      body: { v: 1, spans: [{ type: "text", text: "hi" }] },
    });
    const second = await services.createComment(ctx, {
      pageId: PAGE_ID,
      threadId: THREAD_ID,
      body: { v: 1, spans: [{ type: "text", text: "reply" }] },
    });

    expect(first).toEqual({ threadId: THREAD_ID, commentId: COMMENT_ID });
    expect(second).toEqual({ threadId: THREAD_ID, commentId: COMMENT_ID });
    expect(reply).toHaveBeenCalledWith(expect.anything(), {
      threadId: THREAD_ID,
      expectedPageId: PAGE_ID,
      body: { v: 1, spans: [{ type: "text", text: "reply" }] },
    });
    expect(mutationIds).toEqual(["mut-1", "mut-2"]);
  });
});
