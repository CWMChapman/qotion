import { ACCOUNT_HEADER, ListTeamsResponse, USER_HEADER } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildTestApp } from "../test/harness/app.ts";
import { closeTestDb } from "../test/harness/db.ts";
import { newId } from "./ids.ts";

// Page activity on a plain-http tailnet APP_URL, where MCP/OAuth is not mounted: the real composition, signed in.

const APP_URL = "http://100.64.0.1:4340";
const ENV = { NODE_ENV: "development", TEST_AUTH: "1", TEST_AUTH_TAILNET: "1", MAILER: "memory", HOST: "100.64.0.1", APP_URL };
const WRITE = { origin: APP_URL, host: new URL(APP_URL).host, "content-type": "application/json" };

let app: FastifyInstance;

beforeAll(async () => {
  const before = globalThis.__TN_TEST_ROUTES__;
  globalThis.__TN_TEST_ROUTES__ = true;
  try {
    app = await buildTestApp({ full: { env: ENV } });
  } finally {
    globalThis.__TN_TEST_ROUTES__ = before;
  }
});

afterAll(async () => {
  await app.close();
  await closeTestDb();
});

describe("page activity with MCP off", () => {
  it("answers a signed-in read with 200 while /mcp is not mounted", async () => {
    const signIn = await app.inject({
      method: "POST",
      url: "/api/test/sign-in",
      headers: WRITE,
      payload: { email: `activity-mcp-off-${newId()}@test.local`, name: "Activity" },
    });
    expect(signIn.statusCode, signIn.body).toBe(200);
    const { userId, accountIndex } = signIn.json<{ userId: string; accountIndex: number }>();
    const cookie = [signIn.headers["set-cookie"]].flat().map((c) => String(c).split(";")[0]).join("; ");
    const headers = { cookie, host: WRITE.host, [ACCOUNT_HEADER]: String(accountIndex), [USER_HEADER]: userId };

    const workspaces = await app.inject({ method: "GET", url: "/api/v1/workspaces", headers });
    const workspaceId = z.object({ workspaces: z.array(z.object({ id: z.string() })) }).parse(workspaces.json()).workspaces[0]!.id;
    const teams = await app.inject({ method: "GET", url: `/api/v1/workspaces/${workspaceId}/teams`, headers });
    const teamId = ListTeamsResponse.parse(teams.json()).teams[0]!.id;
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/pages`,
      headers: { ...headers, ...WRITE },
      payload: { teamId, parentPageId: null, afterId: null, title: "Watched" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const pageId = z.object({ page: z.object({ id: z.string() }) }).parse(created.json()).page.id;

    const activity = await app.inject({ method: "GET", url: `/api/v1/workspaces/${workspaceId}/pages/${pageId}/activity`, headers });
    expect(activity.statusCode, activity.body).toBe(200);
    expect((await app.inject({ method: "POST", url: "/mcp" })).statusCode).toBe(404);
  });
});
