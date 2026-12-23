import { ConsentId, DOC_FRAGMENT, ThreadId, WorkspaceId, type YRelPos } from "@tn/core/contracts";
import { flattenBlocks } from "@tn/core/domain";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { seedPage } from "../../../test/harness/content.ts";
import { FIXED_NOW } from "../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import type { Bus } from "../../infra/bus/port.ts";
import type { Jobs } from "../../infra/jobs/port.ts";
import { newId } from "../../ids.ts";
import { createCommentsService } from "../../modules/comments/index.ts";
import { commentThreads, comments } from "../../modules/comments/tables.ts";
import { blocksToYDoc, createPagesPort, locate } from "../../modules/content/index.ts";
import { pages } from "../../modules/content/tables.ts";
import { seedUser } from "../../modules/identity/test-helpers.ts";
import { createMemberDirectory, createWorkspaceAccess } from "../../modules/workspaces/index.ts";
import { seedMember, seedTeam, seedWorkspace } from "../../modules/workspaces/test-helpers.ts";
import { assertToolScope, createToolEnv } from "../ctx.ts";
import type { McpAuthPort, McpPrincipal } from "../ports.ts";
import { createMcpServices } from "../services.ts";
import { createCommentTool } from "./create-comment.ts";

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

type Docs = { readYDocFlushed: () => Promise<Y.Doc | null> };

async function setupEnv(opts: { grantedWorkspaces: WorkspaceId[]; principal: McpPrincipal; docs?: Docs }) {
  const db = getTestDb();
  const access = createWorkspaceAccess({ orm: db.orm });
  const write = { pool: db.pool, jobs: noopJobs, bus: noopBus, newId, afterActivity: [] };
  const commentsSvc = createCommentsService({
    write,
    db: { orm: db.orm },
    pages: createPagesPort(db),
    docs: opts.docs ?? { readYDocFlushed: async () => null },
    workspaces: access,
    getUsersByIds: async () => [],
    mentionHooks: { emit: async () => undefined },
    now: () => FIXED_NOW,
    newId,
  });
  const directory = createMemberDirectory({ db: { orm: db.orm }, access, getUsersByIds: async () => [] });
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
    docs: opts.docs ?? { readYDocFlushed: async () => null },
    comments: commentsSvc,
  });
  const port: McpAuthPort = {
    verifyAccessToken: async () => null,
    verifyApiToken: async () => null,
    grantedWorkspaces: async () =>
      opts.grantedWorkspaces.map((workspaceId) => ({ workspaceId, createdAt: new Date("2026-01-01T00:00:00Z") })),
    memberSince: async (userId, workspaceId) => {
      const f = await access.accessFacts({ userId, workspaceId });
      return f.membership ? new Date("2025-12-01T00:00:00Z") : null;
    },
    locate: (id) => locate(db.orm, id),
  };
  const env = createToolEnv({
    port,
    services,
    principal: opts.principal,
    appUrl: "http://127.0.0.1:4413",
    now: () => FIXED_NOW,
    newId,
    requestId: newId(),
  });
  return { db, env };
}

describe("MCP create_comment tool", () => {
  it("enforces workspace grants, read scope, records actor_kind=agent, and rejects cross-page private thread", async () => {
    const db = getTestDb();
    const user = await seedUser(db, {
      email: `mcp-cc-${newId().slice(-8)}@example.test`,
      name: "Comment Agent User",
    });
    const otherUser = await seedUser(db, {
      email: `mcp-cc-other-${newId().slice(-8)}@example.test`,
      name: "Private Owner",
    });
    const wsGranted = await seedWorkspace(db, { owner: otherUser });
    await seedMember(db, { workspaceId: wsGranted.workspaceId, userId: user.id, role: "member" });
    const wsUngranted = await seedWorkspace(db, { owner: user });

    const grantedPageId = await seedPage(db.orm, {
      workspaceId: wsGranted.workspaceId,
      teamId: wsGranted.teamId,
      createdBy: user.id,
    });
    const ungrantedPageId = await seedPage(db.orm, {
      workspaceId: wsUngranted.workspaceId,
      teamId: wsUngranted.teamId,
      createdBy: user.id,
    });

    // Private team in wsGranted that `user` is NOT a member of (otherUser is owner/creator)
    const privateTeamId = await seedTeam(db, {
      workspaceId: wsGranted.workspaceId,
      name: "Secret",
      visibility: "private",
    });
    const privatePageId = await seedPage(db.orm, {
      workspaceId: wsGranted.workspaceId,
      teamId: privateTeamId,
      createdBy: otherUser.id,
    });
    const privateThreadId = ThreadId.parse(newId());
    await db.orm.insert(commentThreads).values({
      id: privateThreadId,
      workspaceId: wsGranted.workspaceId,
      pageId: privatePageId,
      teamId: privateTeamId,
      blockId: null,
      anchor: { v: 1, kind: "page" },
      createdBy: otherUser.id,
      createdAt: FIXED_NOW,
      lastActivityAt: FIXED_NOW,
    });

    const rwPrincipal: McpPrincipal = {
      kind: "oauth",
      userId: user.id,
      clientId: "agent-client-1",
      consentId: ConsentId.parse(newId()),
      scope: "read_write",
    };
    const { env } = await setupEnv({ grantedWorkspaces: [wsGranted.workspaceId], principal: rwPrincipal });

    // Un-granted workspace's page -> FORBIDDEN
    await expect(
      createCommentTool.run(env, { page_id: ungrantedPageId, body: "Nope" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Granted page -> creates thread with actor_kind = agent
    const created = await createCommentTool.run(env, {
      page_id: grantedPageId,
      block_id: "blk-1",
      body: "Agent review note",
    });
    const [row] = await db.orm
      .select({ actorKind: comments.actorKind, actorClientId: comments.actorClientId })
      .from(comments)
      .where(eq(comments.id, created.comment_id));
    expect(row).toEqual({ actorKind: "agent", actorClientId: "agent-client-1" });

    // Read-scope token -> FORBIDDEN
    const readPrincipal: McpPrincipal = {
      kind: "pat",
      userId: user.id,
      tokenId: "pat-read",
      clientId: "pat:pat-read",
      workspaceId: wsGranted.workspaceId,
      scope: "read",
      createdAt: new Date(),
    };
    expect(() => assertToolScope(readPrincipal, createCommentTool.write)).toThrow();
    const { env: readEnv } = await setupEnv({ grantedWorkspaces: [wsGranted.workspaceId], principal: readPrincipal });
    await expect(
      createCommentTool.run(readEnv, { page_id: grantedPageId, body: "Should fail" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Readable page_id + thread_id of a private-team page -> NOT_FOUND
    await expect(
      createCommentTool.run(env, {
        page_id: grantedPageId,
        thread_id: privateThreadId,
        body: "Cross-page reply",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("anchors quote_text to its one occurrence in the live body, scoped by block_id", async () => {
    const db = getTestDb();
    const user = await seedUser(db, { email: `mcp-cq-${newId().slice(-8)}@example.test`, name: "Quote Agent" });
    const ws = await seedWorkspace(db, { owner: user });
    const pageId = await seedPage(db.orm, { workspaceId: ws.workspaceId, teamId: ws.teamId, createdBy: user.id });
    // Only the live doc has this text (nothing is in page_docs), like text typed just before the call.
    const doc = blocksToYDoc([
      { id: "b1", type: "paragraph", content: "Ship the build" },
      { id: "b2", type: "paragraph", content: "Ship the docs" },
    ]);
    const second = flattenBlocks(doc.getXmlFragment(DOC_FRAGMENT))[1]?.runs[0]?.ref;
    if (!(second instanceof Y.XmlText)) throw new Error("no text");
    second.insert(second.length, " on Friday");
    // The text a stored anchor covers now.
    const textOf = ({ start, end }: { start: YRelPos; end: YRelPos }) => {
      const [from, to] = [start, end].map((position) =>
        Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(Buffer.from(position.b64, "base64url")), doc),
      );
      return from?.type === second && to?.type === second ? second.toString().slice(from.index, to.index) : null;
    };
    const docs = { readYDocFlushed: vi.fn(async () => doc) };
    const principal: McpPrincipal = {
      kind: "oauth",
      userId: user.id,
      clientId: "agent-client-1",
      consentId: ConsentId.parse(newId()),
      scope: "read_write",
    };
    const { env } = await setupEnv({ grantedWorkspaces: [ws.workspaceId], principal, docs });
    const run = (quote_text: string, block_id?: string) =>
      createCommentTool.run(env, { page_id: pageId, body: "Note", quote_text, ...(block_id ? { block_id } : {}) });
    const anchorOf = async (threadId: string) => {
      const [row] = await db.orm
        .select({ anchor: commentThreads.anchor, blockId: commentThreads.blockId })
        .from(commentThreads)
        .where(eq(commentThreads.id, ThreadId.parse(threadId)));
      if (row?.anchor.kind !== "range") throw new Error("not a range thread");
      return { ...row.anchor, stored: row.blockId };
    };

    const unique = await anchorOf((await run("on Friday")).thread_id);
    expect(unique).toMatchObject({ blockId: "b2", stored: "b2", quote: "on Friday" });
    expect(textOf(unique)).toBe("on Friday");

    await expect(run("on Monday")).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringContaining("not found") });
    await expect(run("Ship the")).rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringContaining("ambiguous") });
    expect(await anchorOf((await run("Ship the", "b1")).thread_id)).toMatchObject({ blockId: "b1" });
    await expect(run("on Friday", "b1")).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    // A user who cannot read the page learns nothing about its text.
    const stranger = await seedUser(db, { email: `mcp-cq-no-${newId().slice(-8)}@example.test`, name: "Stranger" });
    const hidden = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Hidden", visibility: "private" });
    const hiddenPageId = await seedPage(db.orm, { workspaceId: ws.workspaceId, teamId: hidden, createdBy: stranger.id });
    docs.readYDocFlushed.mockClear();
    await expect(
      createCommentTool.run(env, { page_id: hiddenPageId, body: "Note", quote_text: "on Friday" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(docs.readYDocFlushed).not.toHaveBeenCalled();

    // A trashed page is refused before any flush or quote search.
    await db.orm.update(pages).set({ trashedAt: FIXED_NOW }).where(eq(pages.id, pageId));
    await expect(run("on Monday")).rejects.toMatchObject({ code: "PAGE_TRASHED" });
    expect(docs.readYDocFlushed).not.toHaveBeenCalled();
  });
});
