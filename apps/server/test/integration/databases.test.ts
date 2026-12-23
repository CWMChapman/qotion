import { randomUUID } from "node:crypto";
import {
  ACCOUNT_HEADER,
  ApiError,
  PROTOCOL,
  USER_HEADER,
  type PropertyId,
} from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../harness/app.ts";
import { startTestServer, type TestServer } from "../harness/server.ts";

import {
  type UserSession,
  authHeaders,
  apiJson,
  testSignIn,
  seedSharedWorkspace,
  seedMemberInto,
  connectWs,
  waitOpen,
  openAndHello,
  nextUntil,
  createCollection,
  createRow,
  createPrivateTeam,
  createPage,
  connectCollabAndExpectDenied,
} from "./databases.helpers.ts";

describe("databases integration (full buildApp, real sockets)", () => {
  let server: TestServer;
  let userA: UserSession;
  let userB: UserSession;

  beforeAll(async () => {
    const prev = (globalThis as { __TN_TEST_ROUTES__?: boolean }).__TN_TEST_ROUTES__;
    (globalThis as { __TN_TEST_ROUTES__?: boolean }).__TN_TEST_ROUTES__ = true;
    let app: FastifyInstance;
    try {
      app = await buildTestApp({ full: { env: { TEST_AUTH: "1", MAILER: "memory" } } });
    } finally {
      (globalThis as { __TN_TEST_ROUTES__?: boolean }).__TN_TEST_ROUTES__ = prev;
    }
    const signedA = await testSignIn(app, `db-alice-${randomUUID()}@test.local`, "db-alice");
    const emailB = `db-bob-${randomUUID()}@test.local`;
    const signedB = await testSignIn(app, emailB, "db-bob");
    server = await startTestServer(app);
    userA = await seedSharedWorkspace(signedA.userId, signedA.cookie);
    userB = await seedMemberInto(server, userA, { ...signedB, email: emailB });
  });

  afterAll(async () => {
    await server.close();
  });

  it("enforces 401 no-cookie, 403 ORIGIN_REJECTED, and 409 ACCOUNT_MISMATCH across all 14 database routes", async () => {
    const { collectionId, titleId, viewId } = await createCollection(server, userA, "Auth Matrix");
    const rowId = await createRow(server, userA, { collectionId, titleId, title: "Row 1" });
    const propRes = await apiJson<{ property: { id: PropertyId } }>(server, {
      method: "POST",
      path: `/api/v1/workspaces/${userA.workspaceId}/collections/${collectionId}/properties`,
      headers: authHeaders(userA, server.origin),
      body: { name: "Notes", type: "text" },
    });
    expect(propRes.status).toBe(201);
    const propId = propRes.data.property.id;

    const w = userA.workspaceId;
    const viewConfig = {
      v: 1,
      id: viewId,
      name: "V",
      type: "table",
      visible: [titleId],
      widths: {},
      sorts: [],
      quickFilters: [],
    };
    const routes: Array<{ method: string; path: string; body?: unknown }> = [
      { method: "POST", path: `/api/v1/workspaces/${w}/collections`, body: { parent: { type: "team", teamId: userA.openTeamId }, inline: false, title: "X" } },
      { method: "GET", path: `/api/v1/workspaces/${w}/collections` },
      { method: "GET", path: `/api/v1/workspaces/${w}/collections/${collectionId}` },
      { method: "PATCH", path: `/api/v1/workspaces/${w}/collections/${collectionId}`, body: { description: "d" } },
      { method: "POST", path: `/api/v1/workspaces/${w}/collections/${collectionId}/properties`, body: { name: "P", type: "text" } },
      { method: "PUT", path: `/api/v1/workspaces/${w}/properties/${propId}`, body: { name: "P2", type: "text", config: {} } },
      { method: "DELETE", path: `/api/v1/workspaces/${w}/properties/${propId}`, body: {} },
      { method: "POST", path: `/api/v1/workspaces/${w}/collections/${collectionId}/views`, body: { name: "V", type: "table" } },
      { method: "PUT", path: `/api/v1/workspaces/${w}/views/${viewId}`, body: { config: viewConfig } },
      { method: "POST", path: `/api/v1/workspaces/${w}/views/${viewId}/move`, body: { afterViewId: null } },
      { method: "DELETE", path: `/api/v1/workspaces/${w}/views/${viewId}`, body: {} },
      { method: "GET", path: `/api/v1/workspaces/${w}/collections/${collectionId}/rows` },
      { method: "POST", path: `/api/v1/workspaces/${w}/collections/${collectionId}/rows`, body: { props: {} } },
      { method: "PATCH", path: `/api/v1/workspaces/${w}/rows/${rowId}`, body: { props: { [titleId]: [{ text: "x" }] } } },
    ];

    for (const r of routes) {
      const noCookie = await apiJson<unknown>(server, {
        method: r.method,
        path: r.path,
        headers: {
          origin: server.origin,
          [ACCOUNT_HEADER]: "0",
          [USER_HEADER]: userA.userId,
          ...(r.body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: r.body,
      });
      expect(noCookie.status, `${r.method} ${r.path} no-cookie`).toBe(401);

      if (r.method !== "GET") {
        const badOrigin = await apiJson<unknown>(server, {
          method: r.method,
          path: r.path,
          headers: {
            origin: "https://evil.example",
            cookie: userA.cookie,
            [ACCOUNT_HEADER]: "0",
            [USER_HEADER]: userA.userId,
            ...(r.body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: r.body,
        });
        expect(badOrigin.status, `${r.method} ${r.path} bad-origin`).toBe(403);
        expect(ApiError.parse(badOrigin.data).error.code).toBe("ORIGIN_REJECTED");
      }

      const mismatch = await apiJson<unknown>(server, {
        method: r.method,
        path: r.path,
        headers: {
          origin: server.origin,
          cookie: userA.cookie,
          [ACCOUNT_HEADER]: "0",
          [USER_HEADER]: userB.userId,
          ...(r.body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: r.body,
      });
      expect(mismatch.status, `${r.method} ${r.path} mismatch`).toBe(409);
      expect(ApiError.parse(mismatch.data).error.code).toBe("ACCOUNT_MISMATCH");
    }
  });

  it("replays row.updated identically to live /ws event and carries changedIds", async () => {
    const { collectionId, titleId } = await createCollection(server, userA, "Replay DB");
    const rowId = await createRow(server, userA, { collectionId, titleId, title: "Before" });

    const live = connectWs(server, userA);
    try {
      const caught = await openAndHello(live.ws, live.q, { workspaceId: userA.workspaceId, since: null, epoch: null });
      const patch = await apiJson<{ row: { id: string } }>(server, {
        method: "PATCH",
        path: `/api/v1/workspaces/${userA.workspaceId}/rows/${rowId}`,
        headers: authHeaders(userA, server.origin),
        body: { props: { [titleId]: [{ text: "After" }] } },
      });
      expect(patch.status).toBe(200);

      const liveSeen = await nextUntil(live.q, (m) => m["event"] === "row.updated");
      const liveEv = liveSeen.at(-1);
      expect(liveEv).toMatchObject({ event: "row.updated", changedIds: [titleId] });

      const replay = connectWs(server, userA);
      try {
        await waitOpen(replay.ws);
        replay.ws.send(
          JSON.stringify({ type: "hello", protocol: PROTOCOL, workspaceId: userA.workspaceId, since: caught.seq, epoch: caught.epoch }),
        );
        const replayed = await nextUntil(replay.q, (m) => m["type"] === "caught_up");
        const replayEv = replayed.find((m) => m["event"] === "row.updated");
        expect(replayEv).toEqual(liveEv);
        expect(replayEv).toMatchObject({ changedIds: [titleId] });
      } finally {
        replay.ws.close();
      }
    } finally {
      live.ws.close();
    }
  });

  it("hides linked-view events on private host pages from non-host-team DB members (live and replay)", async () => {
    const secretTeamId = await createPrivateTeam(userA, "Secret Host Team");
    const hostPageId = await createPage(server, userA, { teamId: secretTeamId, title: "Private Host" });
    const { collectionId } = await createCollection(server, userA, "Open DB");

    const wsA = connectWs(server, userA);
    const wsB = connectWs(server, userB);
    try {
      await openAndHello(wsA.ws, wsA.q, { workspaceId: userA.workspaceId, since: null, epoch: null });
      const caughtB = await openAndHello(wsB.ws, wsB.q, { workspaceId: userB.workspaceId, since: null, epoch: null });

      const linkedRes = await apiJson<{ view: { id: string } }>(server, {
        method: "POST",
        path: `/api/v1/workspaces/${userA.workspaceId}/collections/${collectionId}/views`,
        headers: authHeaders(userA, server.origin),
        body: { name: "Secret Linked", type: "table", hostPageId },
      });
      expect(linkedRes.status).toBe(201);
      await nextUntil(wsA.q, (m) => m["event"] === "view.created");

      const markerTitle = `Open Marker ${randomUUID()}`;
      await createPage(server, userA, { teamId: userA.openTeamId, title: markerTitle });
      const seenB = await nextUntil(wsB.q, (m) => m["event"] === "page.created");
      expect(seenB.some((m) => String(m["event"]).startsWith("view."))).toBe(false);

      const wsBReplay = connectWs(server, userB);
      try {
        await waitOpen(wsBReplay.ws);
        wsBReplay.ws.send(
          JSON.stringify({
            type: "hello",
            protocol: PROTOCOL,
            workspaceId: userB.workspaceId,
            since: caughtB.seq,
            epoch: caughtB.epoch,
          }),
        );
        const replayedB = await nextUntil(wsBReplay.q, (m) => m["type"] === "caught_up");
        expect(replayedB.some((m) => m["event"] === "page.created")).toBe(true);
        expect(replayedB.some((m) => String(m["event"]).startsWith("view."))).toBe(false);
      } finally {
        wsBReplay.ws.close();
      }
    } finally {
      wsA.ws.close();
      wsB.ws.close();
    }
  });

  it("cascades DB move to private team: page.left, 404 row GET, no search hit, no row.*, /collab refused", async () => {
    const secretTeamId = await createPrivateTeam(userA, "Vault Team");
    const { collectionId, titleId } = await createCollection(server, userA, "Moving DB");
    const uniqueRowTitle = `ConfidentialRow-${randomUUID()}`;
    const rowId = await createRow(server, userA, { collectionId, titleId, title: uniqueRowTitle });

    const wsB = connectWs(server, userB);
    try {
      await openAndHello(wsB.ws, wsB.q, { workspaceId: userB.workspaceId, since: null, epoch: null });

      const moveRes = await apiJson<unknown>(server, {
        method: "POST",
        path: `/api/v1/workspaces/${userA.workspaceId}/pages/${collectionId}/move`,
        headers: authHeaders(userA, server.origin),
        body: { teamId: secretTeamId, parentPageId: null, afterId: null },
      });
      expect(moveRes.status).toBe(200);

      const leftSeen = await nextUntil(wsB.q, (m) => m["event"] === "page.left");
      const leftEv = leftSeen.at(-1) as { pageIds?: string[] } | undefined;
      expect(leftEv?.pageIds).toEqual(expect.arrayContaining([collectionId, rowId]));

      const rowGet = await apiJson<unknown>(server, {
        method: "GET",
        path: `/api/v1/workspaces/${userB.workspaceId}/pages/${rowId}`,
        headers: authHeaders(userB, server.origin),
      });
      expect(rowGet.status).toBe(404);

      const searchRes = await apiJson<{ hits: unknown[] }>(server, {
        method: "GET",
        path: `/api/v1/workspaces/${userB.workspaceId}/search?q=${encodeURIComponent(uniqueRowTitle)}&kind=row`,
        headers: authHeaders(userB, server.origin),
      });
      expect(searchRes.status).toBe(200);
      expect(searchRes.data.hits).toEqual([]);

      const patchRow = await apiJson<unknown>(server, {
        method: "PATCH",
        path: `/api/v1/workspaces/${userA.workspaceId}/rows/${rowId}`,
        headers: authHeaders(userA, server.origin),
        body: { props: { [titleId]: [{ text: `${uniqueRowTitle}-2` }] } },
      });
      expect(patchRow.status).toBe(200);

      await createPage(server, userA, { teamId: userA.openTeamId, title: "Post-move barrier" });
      const afterMove = await nextUntil(wsB.q, (m) => m["event"] === "page.created");
      expect(afterMove.some((m) => String(m["event"]).startsWith("row."))).toBe(false);

      const reason = await connectCollabAndExpectDenied(server, userB, rowId);
      expect(reason.length).toBeGreaterThan(0);
    } finally {
      wsB.ws.close();
    }
  });

  it("enforces row trash/restore rules and rejects row move with 400 INVALID_PARENT", async () => {
    const { collectionId, titleId } = await createCollection(server, userA, "Trash Rules DB");
    const rowId = await createRow(server, userA, { collectionId, titleId, title: "Row R" });
    const w = userA.workspaceId;

    const moveRow = await apiJson<unknown>(server, {
      method: "POST",
      path: `/api/v1/workspaces/${w}/pages/${rowId}/move`,
      headers: authHeaders(userA, server.origin),
      body: { teamId: userA.openTeamId, parentPageId: null, afterId: null },
    });
    expect(moveRow.status).toBe(400);
    expect(ApiError.parse(moveRow.data).error.code).toBe("INVALID_PARENT");

    const trashR = await apiJson<unknown>(server, {
      method: "POST",
      path: `/api/v1/workspaces/${w}/pages/${rowId}/trash`,
      headers: authHeaders(userA, server.origin),
      body: {},
    });
    expect(trashR.status).toBe(200);

    const trashD = await apiJson<unknown>(server, {
      method: "POST",
      path: `/api/v1/workspaces/${w}/pages/${collectionId}/trash`,
      headers: authHeaders(userA, server.origin),
      body: {},
    });
    expect(trashD.status).toBe(200);

    const restoreRBlocked = await apiJson<unknown>(server, {
      method: "POST",
      path: `/api/v1/workspaces/${w}/pages/${rowId}/restore`,
      headers: authHeaders(userA, server.origin),
      body: {},
    });
    expect(restoreRBlocked.status).toBe(409);
    expect(ApiError.parse(restoreRBlocked.data).error.code).toBe("PAGE_TRASHED");

    const restoreD = await apiJson<unknown>(server, {
      method: "POST",
      path: `/api/v1/workspaces/${w}/pages/${collectionId}/restore`,
      headers: authHeaders(userA, server.origin),
      body: {},
    });
    expect(restoreD.status).toBe(200);

    const restoreR = await apiJson<unknown>(server, {
      method: "POST",
      path: `/api/v1/workspaces/${w}/pages/${rowId}/restore`,
      headers: authHeaders(userA, server.origin),
      body: {},
    });
    expect(restoreR.status).toBe(200);

    const listRows = await apiJson<{ rows: Array<{ id: string }> }>(server, {
      method: "GET",
      path: `/api/v1/workspaces/${w}/collections/${collectionId}/rows`,
      headers: authHeaders(userA, server.origin),
    });
    expect(listRows.status).toBe(200);
    expect(listRows.data.rows.map((r) => r.id)).toContain(rowId);
  });
});
