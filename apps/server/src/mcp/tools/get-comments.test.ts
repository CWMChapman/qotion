import { CommentId, GetCommentsOutput, ThreadId, UNTRUSTED_NOTICE, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { seedPage } from "../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import type { Bus } from "../../infra/bus/port.ts";
import type { Jobs } from "../../infra/jobs/port.ts";
import { newId } from "../../ids.ts";
import { createCommentsService } from "../../modules/comments/index.ts";
import { commentThreads, comments } from "../../modules/comments/tables.ts";
import { blocksToYDoc, createPagesPort, locate } from "../../modules/content/index.ts";
import { getUsersByIds } from "../../modules/identity/index.ts";
import { seedUser } from "../../modules/identity/test-helpers.ts";
import { createMemberDirectory, createWorkspaceAccess } from "../../modules/workspaces/index.ts";
import { seedWorkspace } from "../../modules/workspaces/test-helpers.ts";
import { createToolEnv } from "../ctx.ts";
import type { McpAuthPort, McpPrincipal } from "../ports.ts";
import { createMcpServices } from "../services.ts";
import { getCommentsTool, renderCommentMarkdown } from "./get-comments.ts";

afterAll(async () => {
  await closeTestDb();
});

const noopJobs: Jobs = {
  enqueue: async () => undefined,
  register: async () => undefined,
  schedule: async () => undefined,
  start: async () => undefined,
  stop: async () => undefined,
};
const noopBus: Bus = { publish: () => undefined, subscribe: () => () => undefined, close: async () => undefined };

describe("MCP get_comments tool", () => {
  it("omits deleted text, strips javascript: links, and renders foreign mentions as @unknown", async () => {
    const db = getTestDb();
    const user = await seedUser(db, {
      email: `mcp-gc-${newId().slice(-8)}@example.test`,
      name: "Ada Lovelace",
    });
    const foreignUser = await seedUser(db, {
      email: `mcp-gc-foreign-${newId().slice(-8)}@example.test`,
      name: "Outsider",
    });
    const ws = await seedWorkspace(db, { owner: user });
    const pageId = await seedPage(db.orm, { workspaceId: ws.workspaceId, teamId: ws.teamId, createdBy: user.id });

    const threadId = ThreadId.parse(newId());
    await db.orm.insert(commentThreads).values({
      id: threadId,
      workspaceId: ws.workspaceId,
      pageId,
      teamId: ws.teamId,
      blockId: "blk-9",
      anchorKind: "block",
      anchor: { v: 1, kind: "block", blockId: "blk-9" },
      createdBy: user.id,
      createdAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
    });

    // A range thread keeps its stored quote; a block thread whose block is not in the doc has none.
    const rangeThreadId = ThreadId.parse(newId());
    const goneThreadId = ThreadId.parse(newId());
    const position = { fmt: "y13" as const, b64: "AAAA" };
    const base = { workspaceId: ws.workspaceId, pageId, teamId: ws.teamId, createdBy: user.id, createdAt: FIXED_NOW };
    await db.orm.insert(commentThreads).values([
      {
        ...base,
        id: rangeThreadId,
        blockId: "blk-9",
        anchorKind: "range",
        anchor: { v: 1, kind: "range", blockId: "blk-9", endBlockId: "blk-9", start: position, end: position, quote: "old words" },
        lastActivityAt: new Date(FIXED_NOW.getTime() - 1_000),
      },
      {
        ...base,
        id: goneThreadId,
        blockId: "blk-gone",
        anchorKind: "block",
        anchor: { v: 1, kind: "block", blockId: "blk-gone" },
        lastActivityAt: new Date(FIXED_NOW.getTime() - 2_000),
      },
    ]);

    const deletedCommentId = CommentId.parse(newId());
    const xssCommentId = CommentId.parse(newId());
    const mentionCommentId = CommentId.parse(newId());

    // Seed directly to bypass SafeUrl and mention sanitizer so we test read-time defense-in-depth.
    await db.orm.insert(comments).values([
      {
        id: deletedCommentId,
        workspaceId: ws.workspaceId,
        threadId,
        authorId: user.id,
        actorKind: "user",
        body: null,
        createdAt: new Date(FIXED_NOW.getTime()),
        deletedAt: FIXED_NOW,
      },
      {
        id: xssCommentId,
        workspaceId: ws.workspaceId,
        threadId,
        authorId: user.id,
        actorKind: "user",
        body: {
          v: 1,
          spans: [
            { type: "text", text: "good link", href: "https://example.com/ok" },
          ],
        },
        createdAt: new Date(FIXED_NOW.getTime() + 1_000),
      },
      {
        id: mentionCommentId,
        workspaceId: ws.workspaceId,
        threadId,
        authorId: foreignUser.id,
        actorKind: "user",
        body: {
          v: 1,
          spans: [
            { type: "text", text: "Hello " },
            { type: "mention", userId: UserId.parse(user.id) },
            { type: "text", text: " and " },
            { type: "mention", userId: UserId.parse(foreignUser.id) },
          ],
        },
        createdAt: new Date(FIXED_NOW.getTime() + 2_000),
      },
    ]);

    const access = createWorkspaceAccess({ orm: db.orm });
    const write = { pool: db.pool, jobs: noopJobs, bus: noopBus, newId, afterActivity: [] };
    const commentsSvc = createCommentsService({
      write,
      db: { orm: db.orm },
      pages: createPagesPort(db),
      docs: { readYDocFlushed: async () => null },
      workspaces: access,
      getUsersByIds: (d, ids) => getUsersByIds({ ...db, orm: d.orm }, [...ids]),
      mentionHooks: { emit: async () => undefined },
      now: () => FIXED_NOW,
      newId,
    });
    const directory = createMemberDirectory({
      db: { orm: db.orm },
      access,
      getUsersByIds: (ids) => getUsersByIds(db, ids),
    });
    const unused = () => {
      throw new Error("unused");
    };
    const services = createMcpServices({
      newId,
      workspaces: { get: unused },
      directory,
      search: { search: unused },
      pages: { get: unused, create: unused, patch: unused, move: unused, trash: unused, restore: unused },
      pageMarkdown: unused,
      collections: { create: unused, get: unused },
      rows: { list: unused, create: unused, patch: unused },
      properties: { create: unused, update: unused, remove: unused },
      views: { create: unused, update: unused },
      docWriter: { applyMarkdown: unused, placeDatabaseBlock: unused },
      docs: { readYDocFlushed: async () => blocksToYDoc([{ id: "blk-9", type: "paragraph", content: "Ship it on Friday" }]) },
      comments: commentsSvc,
    });
    const principal: McpPrincipal = {
      kind: "pat",
      userId: user.id,
      tokenId: "pat-1",
      clientId: "pat:pat-1",
      workspaceId: ws.workspaceId,
      scope: "read",
      createdAt: new Date(),
    };
    const port: McpAuthPort = {
      verifyAccessToken: async () => null,
      verifyApiToken: async () => null,
      grantedWorkspaces: async () => [],
      memberSince: async (userId, workspaceId: WorkspaceId) => {
        const f = await access.accessFacts({ userId, workspaceId });
        return f.membership ? new Date("2025-12-01T00:00:00Z") : null;
      },
      locate: (id) => locate(db.orm, id),
    };
    const env = createToolEnv({
      port,
      services,
      principal,
      appUrl: "http://127.0.0.1:4413",
      now: () => FIXED_NOW,
      newId,
      requestId: newId(),
    });

    const raw = await getCommentsTool.run(env, { page_id: pageId });
    const parsed = GetCommentsOutput.parse(raw);
    expect(parsed.notice).toBe(UNTRUSTED_NOTICE);
    expect(parsed.threads).toHaveLength(3);
    const byId = new Map(parsed.threads.map((t) => [t.id, t]));
    expect(byId.get(rangeThreadId)).toMatchObject({ anchor_kind: "range", quote: "old words" });
    expect(byId.get(goneThreadId)).toMatchObject({ anchor_kind: "block", block_id: "blk-gone", quote: null });
    // Anchor fields; the quote is page text, so it travels in the same envelope as the untrusted notice.
    const main = byId.get(threadId);
    expect(main).toMatchObject({
      anchor_kind: "block",
      block_id: "blk-9",
      quote: "Ship it on Friday",
      last_activity_at: FIXED_NOW.toISOString(),
    });
    const items = main?.comments ?? [];
    expect(items).toHaveLength(3);

    expect(items[0]).toMatchObject({ id: deletedCommentId, deleted: true, text_markdown: null });
    expect(items[1]).toMatchObject({
      id: xssCommentId,
      deleted: false,
      text_markdown: "[good link](https://example.com/ok)",
    });
    expect(items[2]).toMatchObject({
      id: mentionCommentId,
      author_name: "@unknown",
      deleted: false,
      text_markdown: "Hello @Ada Lovelace and @unknown",
    });

    // Defense-in-depth: even if a javascript: href reaches renderCommentMarkdown, it is stripped.
    const unsafeRendered = renderCommentMarkdown(
      {
        v: 1,
        spans: [
          { type: "text", text: "bad link", href: "javascript:alert(1)" },
          { type: "text", text: " and " },
          { type: "text", text: "ok", href: "https://example.com" },
        ],
      },
      {},
    );
    expect(unsafeRendered).toBe("bad link and [ok](https://example.com)");
    expect(unsafeRendered).not.toContain("javascript:");
  });
});
