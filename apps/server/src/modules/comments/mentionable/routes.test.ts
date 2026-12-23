import {
  ACCOUNT_HEADER,
  ApiError,
  MentionableResponse,
  USER_HEADER,
  UserId,
  type PageId,
} from "@tn/core/contracts";
import { asc, eq } from "drizzle-orm";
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
import { createPagesPort } from "../../content/index.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { workspaceMembers } from "../../workspaces/tables.ts";
import { seedMember, seedTeam, seedTeamMember, seedWorkspace } from "../../workspaces/test-helpers.ts";
import { mentionablePlugin } from "./routes.ts";

const APP_ORIGIN = "http://localhost:3000";
const db = getTestDb();
const auth = createFakeAuth();

let app: FastifyInstance;
let ownerId: UserId;
let memberId: UserId;
let percentUserId: UserId;
let underscoreUserId: UserId;
let outsiderId: UserId;
let openPageId: PageId;
let privatePageId: PageId;
let foreignPageId: PageId;

const OWNER_COOKIE = "dev-mentionable-owner";
const MEMBER_COOKIE = "dev-mentionable-member";
const OUTSIDER_COOKIE = "dev-mentionable-outsider";

const headersFor = (userId: UserId, cookie: string) => ({
  cookie: `tn-fake=${cookie}`,
  [ACCOUNT_HEADER]: "0",
  [USER_HEADER]: userId,
  origin: APP_ORIGIN,
});

beforeAll(async () => {
  const ws = await seedWorkspace(db);
  ownerId = ws.userId;
  memberId = (await seedMember(db, { workspaceId: ws.workspaceId })).userId;

  const percentUser = await seedUser(db, { email: `pct-${newId().slice(-12)}@example.test`, name: "Ada 100% Lovelace" });
  const underscoreUser = await seedUser(db, { email: `und-${newId().slice(-12)}@example.test`, name: "Grace_Hopper" });
  await seedMember(db, { workspaceId: ws.workspaceId, userId: percentUser.id });
  await seedMember(db, { workspaceId: ws.workspaceId, userId: underscoreUser.id });
  percentUserId = percentUser.id;
  underscoreUserId = underscoreUser.id;

  const privateTeamId = await seedTeam(db, { workspaceId: ws.workspaceId, name: "Private", visibility: "private" });
  await seedTeamMember(db, { workspaceId: ws.workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });

  openPageId = await seedPage(db.orm, { workspaceId: ws.workspaceId, teamId: ws.teamId, createdBy: ownerId });
  privatePageId = await seedPage(db.orm, { workspaceId: ws.workspaceId, teamId: privateTeamId, createdBy: ownerId });

  const otherWs = await seedWorkspace(db);
  foreignPageId = await seedPage(db.orm, { workspaceId: otherWs.workspaceId, teamId: otherWs.teamId, createdBy: otherWs.userId });

  const outsider = await seedUser(db, { email: `outsider-${newId().slice(-12)}@example.test`, name: "Outsider" });
  outsiderId = outsider.id;

  const [owner, member] = await getUsersByIds(db, [ownerId, memberId]);
  if (owner === undefined || member === undefined) throw new Error("missing seeded users");
  auth.addDevice(OWNER_COOKIE, [owner]);
  auth.addDevice(MEMBER_COOKIE, [member]);
  auth.addDevice(OUTSIDER_COOKIE, [outsider]);

  const pages = createPagesPort(db);
  const workspaces = createWorkspaceAccess({ orm: db.orm });
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          await a.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
          await a.register(ctxPlugin, { auth, newId });
          await a.register(mentionablePlugin, {
            db,
            pages,
            workspaces,
            listMemberIds: async (d, wsId) => {
              const rows = await d.orm
                .select({ userId: workspaceMembers.userId })
                .from(workspaceMembers)
                .where(eq(workspaceMembers.workspaceId, wsId))
                .orderBy(asc(workspaceMembers.createdAt), asc(workspaceMembers.userId));
              return rows.map((r) => UserId.parse(r.userId));
            },
            getUsersByIds: (_d, ids) => getUsersByIds(db, ids),
          });
        },
      },
    ],
  });
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("mentionable HTTP routes & OpenAPI", () => {
  it("documents /api/v1/comments/mentionable strictly", async () => {
    await expectRoutesDocumented(app, "/api/v1/comments", { strict: true });
  });

  it("lists only private-team members for a private-team page", async () => {
    // Owner + Ada + Grace + Member all exist; only Owner is in privateTeamId
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/comments/mentionable?pageId=${privatePageId}&q=a`,
      headers: headersFor(ownerId, OWNER_COOKIE),
    });
    expect(res.statusCode).toBe(200);
    const parsed = MentionableResponse.parse(res.json());
    expect(parsed.users.some((u) => u.id === percentUserId)).toBe(false);
    expect(parsed.users.every((u) => u.id === ownerId)).toBe(true);
  });

  it("matches % and _ literally without SQL wildcard expansion", async () => {
    const pctRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments/mentionable?pageId=${openPageId}&q=${encodeURIComponent("%")}`,
      headers: headersFor(ownerId, OWNER_COOKIE),
    });
    expect(pctRes.statusCode).toBe(200);
    const pctUsers = MentionableResponse.parse(pctRes.json()).users;
    expect(pctUsers.map((u) => u.id)).toEqual([percentUserId]);

    const undRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments/mentionable?pageId=${openPageId}&q=_`,
      headers: headersFor(ownerId, OWNER_COOKIE),
    });
    expect(undRes.statusCode).toBe(200);
    const undUsers = MentionableResponse.parse(undRes.json()).users;
    expect(undUsers.map((u) => u.id)).toEqual([underscoreUserId]);
  });

  it("returns 404 ApiError for non-reader caller and foreign-workspace page", async () => {
    const nonReaderRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments/mentionable?pageId=${privatePageId}&q=a`,
      headers: headersFor(memberId, MEMBER_COOKIE),
    });
    expect(nonReaderRes.statusCode).toBe(404);
    expect(ApiError.parse(nonReaderRes.json()).error.code).toBe("NOT_FOUND");

    const outsiderRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments/mentionable?pageId=${openPageId}&q=a`,
      headers: headersFor(outsiderId, OUTSIDER_COOKIE),
    });
    expect(outsiderRes.statusCode).toBe(404);
    expect(ApiError.parse(outsiderRes.json()).error.code).toBe("NOT_FOUND");

    const foreignRes = await app.inject({
      method: "GET",
      url: `/api/v1/comments/mentionable?pageId=${foreignPageId}&q=a`,
      headers: headersFor(ownerId, OWNER_COOKIE),
    });
    expect(foreignRes.statusCode).toBe(404);
    expect(ApiError.parse(foreignRes.json()).error.code).toBe("NOT_FOUND");
  });
});
