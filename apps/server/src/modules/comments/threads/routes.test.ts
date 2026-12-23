import {
  ACCOUNT_HEADER,
  ApiError,
  CommentResponse,
  MUTATION_HEADER,
  ThreadResponse,
  ThreadsResponse,
  USER_HEADER,
  type PageId,
  type UserId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../../../test/harness/app.ts";
import { seedPage } from "../../../../test/harness/content.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { createFakeAuth } from "../../../../test/harness/fake-auth.ts";
import { expectRoutesDocumented } from "../../../../test/harness/openapi.ts";
import { ctxPlugin } from "../../../http/ctx.ts";
import { securityPlugin } from "../../../http/security.ts";
import { newId } from "../../../ids.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { seedWorkspace } from "../../workspaces/test-helpers.ts";
import { commentsPlugin } from "./routes.ts";
import { createTestComments, seedCommentsWorld } from "./test-helpers.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const t = createTestComments(db);
const auth = createFakeAuth();

let app: FastifyInstance;
let world: Awaited<ReturnType<typeof seedCommentsWorld>>;
let outsiderId: UserId;
let pageId: PageId;
let foreignPageId: PageId;

const OWNER_COOKIE = "dev-comments-owner";
const MEMBER_COOKIE = "dev-comments-member";
const OUTSIDER_COOKIE = "dev-comments-outsider";

const headersFor = (userId: UserId, cookie: string, extra: Record<string, string> = {}) => ({
  cookie: `tn-fake=${cookie}`,
  [ACCOUNT_HEADER]: "0",
  [USER_HEADER]: userId,
  ...extra,
});
const asOwner = (extra: Record<string, string> = {}) =>
  headersFor(world.ownerId, OWNER_COOKIE, { origin: APP_ORIGIN, "content-type": "application/json", ...extra });
const asMember = (extra: Record<string, string> = {}) =>
  headersFor(world.memberId, MEMBER_COOKIE, { origin: APP_ORIGIN, "content-type": "application/json", ...extra });
const asOutsider = (extra: Record<string, string> = {}) =>
  headersFor(outsiderId, OUTSIDER_COOKIE, { origin: APP_ORIGIN, "content-type": "application/json", ...extra });

beforeAll(async () => {
  world = await seedCommentsWorld(db);
  const otherWs = await seedWorkspace(db);
  pageId = await seedPage(db.orm, { workspaceId: world.workspaceId, teamId: world.teamId, createdBy: world.ownerId });
  foreignPageId = await seedPage(db.orm, { workspaceId: otherWs.workspaceId, teamId: otherWs.teamId, createdBy: otherWs.userId });

  const outsider = await seedUser(db, { email: `outsider-${newId().slice(-12)}@example.test`, name: "Outsider" });
  outsiderId = outsider.id;
  const [owner, member] = await getUsersByIds(db, [world.ownerId, world.memberId]);
  if (owner === undefined || member === undefined) throw new Error("missing seeded users");
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(MEMBER_COOKIE, [member]);
  auth.addDevice(OUTSIDER_COOKIE, [outsider]);

  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(commentsPlugin, { service: t.service, access: t.workspaces, pages: t.pages, db });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("comments HTTP routes & OpenAPI", () => {
  it("documents every /api/v1/comments route strictly", async () => {
    await expectRoutesDocumented(app, "/api/v1/comments", { strict: true });
  });

  it("handles happy paths and error shapes matching ApiError", async () => {
    const body = { v: 1, spans: [{ type: "text", text: "Route hello" }] };

    // POST /api/v1/comments/threads
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/comments/threads",
      headers: asOwner({ [MUTATION_HEADER]: newId() }),
      payload: { pageId, blockId: "b-1", body },
    });
    expect(createRes.statusCode).toBe(201);
    const { thread } = ThreadResponse.parse(createRes.json());
    expect(thread.comments[0]?.author.name).toBeTruthy();

    // GET /api/v1/comments
    const listRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments?pageId=${pageId}`,
      headers: headersFor(world.ownerId, OWNER_COOKIE),
    });
    expect(listRes.statusCode).toBe(200);
    const listed = ThreadsResponse.parse(listRes.json()).threads.find((th) => th.id === thread.id);
    expect(listed?.comments[0]?.author.name).toBe(thread.comments[0]?.author.name);

    // POST /api/v1/comments/threads/:threadId/replies
    const replyRes = await app.inject({
      method: "POST",
      url: `/api/v1/comments/threads/${thread.id}/replies`,
      headers: asMember({ [MUTATION_HEADER]: newId() }),
      payload: { body },
    });
    expect(replyRes.statusCode).toBe(201);
    const { comment: reply } = CommentResponse.parse(replyRes.json());
    expect(reply.author.name).toBeTruthy();

    // PATCH /api/v1/comments/:commentId (happy + 403 non-author)
    const forbidPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/comments/${reply.id}`,
      headers: asOwner(),
      payload: { body },
    });
    expect(forbidPatch.statusCode).toBe(403);
    expect(ApiError.parse(forbidPatch.json()).error.code).toBe("FORBIDDEN");

    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/comments/${reply.id}`,
      headers: asMember(),
      payload: { body: { v: 1, spans: [{ type: "text", text: "Updated" }] } },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(CommentResponse.parse(patchRes.json()).comment.version).toBe(2);

    // POST /api/v1/comments/threads/:threadId/resolve
    const resolveRes = await app.inject({
      method: "POST",
      url: `/api/v1/comments/threads/${thread.id}/resolve`,
      headers: asOwner(),
      payload: { resolved: true },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(ThreadResponse.parse(resolveRes.json()).thread.resolvedAt).not.toBeNull();

    // DELETE /api/v1/comments/:commentId
    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/comments/${reply.id}`,
      headers: asMember(),
      payload: {},
    });
    expect(delRes.statusCode).toBe(204);

    // Unknown id vs outsider on foreign page -> identical 404 body shape
    const unknownRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments?pageId=${newId()}`,
      headers: headersFor(world.ownerId, OWNER_COOKIE),
    });
    const foreignRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments?pageId=${foreignPageId}`,
      headers: asOutsider(),
    });
    expect(unknownRes.statusCode).toBe(404);
    expect(foreignRes.statusCode).toBe(404);
    expect(ApiError.parse(unknownRes.json()).error.code).toBe("NOT_FOUND");
    expect(ApiError.parse(foreignRes.json()).error.code).toBe("NOT_FOUND");
  });
});
