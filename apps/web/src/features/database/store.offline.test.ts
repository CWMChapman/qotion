import "fake-indexeddb/auto";
import {
  type CollectionId,
  CollectionBundle,
  IF_MATCH_HEADER,
  MUTATION_HEADER,
  type PropertyId,
  Row,
  type RowId,
  UserId,
  type ViewId,
  WorkspaceId,
  WsServerMessage,
} from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAccountDirectory } from "../../common/api/accounts.ts";
import { createApiClient } from "../../common/api/client.ts";
import { ApiError } from "../../common/api/errors.ts";
import { createGateway, isQueuedOffline, registerQueueableKind } from "../../common/api/gateway.ts";
import type { ApiClient, HttpMethod, ResponseSchema, SendOptions } from "../../common/api/client.ts";
import { closeUserResources, type OutboxItem } from "../../common/offline/db.ts";
import { startOutboxFlusher } from "../../common/offline/flush.ts";
import { list, remove } from "../../common/offline/outbox.ts";
import { getPending } from "../../common/offline/pending.ts";
import { createDatabaseApi, rowPatchOp } from "./api.ts";
import { createDatabaseStore, type ServerEventMessage } from "./store.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const U1 = uid(2) as UserId;
const TEAM = uid(4);
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const V = uid(40) as ViewId;
const R1 = uid(50) as RowId;
const AT = "2026-12-09T10:00:00.000Z";

function makeBundle(): CollectionBundle {
  return CollectionBundle.parse({
    collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Tasks", description: "", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
    properties: [{ collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 }],
    views: [{ collectionId: C, hostPageId: null, config: { v: 1, id: V, name: "Table", type: "table", visible: [TITLE], widths: {}, sorts: [], quickFilters: [] }, position: "a0", version: 1 }],
  });
}

function makeRow(title: string, version: number): Row {
  return Row.parse({
    id: R1,
    collectionId: C,
    title,
    props: { [TITLE]: [{ text: title }] },
    position: "a0",
    version,
    createdAt: AT,
    createdBy: U1,
    updatedAt: AT,
    updatedBy: U1,
  });
}

function setupStore(opts: { online: () => boolean }) {
  const outbox: OutboxItem[] = [];
  const gets: string[] = [];
  const bundle = makeBundle();
  const initialRow = makeRow("Alpha", 3);

  const client: Pick<ApiClient, "get" | "send"> = {
    async get<T>(path: string, schema: ResponseSchema<T>): Promise<T> {
      gets.push(path);
      if (path.endsWith(`/collections/${C}`)) return schema.parse(bundle);
      return schema.parse({ rows: [initialRow], nextCursor: null, truncated: false });
    },
    async send<T>(...args: [HttpMethod, string, unknown, ResponseSchema<T>, SendOptions]): Promise<T> {
      const [, , , schema] = args;
      if (!opts.online()) throw new ApiError("NETWORK", "Offline", { status: 0 });
      return schema.parse({ row: makeRow("Beta", 4), version: 4, overwrote: [] });
    },
  };

  const gateway = createGateway(client as ApiClient, {
    enqueue: async (item) => {
      outbox.push(item);
      return outbox.length;
    },
    now: () => AT,
  });
  const api = createDatabaseApi(() => ({ client, gateway }));
  let seq = 0;
  const store = createDatabaseStore({ api, accountIndex: () => 0, newId: () => `cmid-${++seq}` });
  return { store, outbox, gets };
}

describe("database store offline patchRow", () => {
  it("keeps optimistic value and pending[cmid] when queued offline, then adopts echo version on replay", async () => {
    let online = false;
    const { store, outbox, gets } = setupStore({ online: () => online });
    store.actions.bind({ userId: U1, workspaceId: WS });
    await store.actions.loadCollection(C);

    store.actions.patchRow(R1, { [TITLE]: [{ text: "OfflineEdit" }] });
    await Promise.resolve();
    await Promise.resolve();

    const afterOffline = store.getState();
    expect(outbox).toHaveLength(1);
    expect(afterOffline.rows[R1]?.props[TITLE]).toEqual([{ text: "OfflineEdit" }]);
    expect(afterOffline.rows[R1]?.version).toBe(3);
    expect(afterOffline.pending["cmid-1"]).toBeDefined();
    expect(afterOffline.notices).toHaveLength(0);
    // Two "derived" notices while the write is queued: one read, and only once it settles.
    const read = gets.length;
    store.actions.refreshRow(R1);
    store.actions.refreshRow(R1);
    expect(gets).toHaveLength(read);

    // Replay echo arrives with the same clientMutationId
    online = true;
    const echo = WsServerMessage.parse({
      type: "event",
      seq: 1,
      prev: 0,
      at: AT,
      workspaceId: WS,
      teamId: TEAM,
      actor: { kind: "user", id: U1 },
      clientMutationId: "cmid-1",
      event: "row.updated",
      collectionId: C,
      rowId: R1,
      changedIds: [TITLE],
      changed: { [TITLE]: [{ text: "OfflineEdit" }] },
      version: 9,
    });
    if (echo.type === "event") store.actions.applyEvent(echo as ServerEventMessage);

    const afterEcho = store.getState();
    expect(afterEcho.pending["cmid-1"]).toBeUndefined();
    expect(afterEcho.rows[R1]?.version).toBe(9);
    await vi.waitFor(() => expect(gets).toHaveLength(read + 1));
  });

  it("adopts response version when online", async () => {
    const { store, outbox } = setupStore({ online: () => true });
    store.actions.bind({ userId: U1, workspaceId: WS });
    await store.actions.loadCollection(C);

    store.actions.patchRow(R1, { [TITLE]: [{ text: "Beta" }] });
    await Promise.resolve();
    await Promise.resolve();

    const state = store.getState();
    expect(outbox).toHaveLength(0);
    expect(state.pending["cmid-1"]).toBeUndefined();
    expect(state.rows[R1]?.version).toBe(4);
  });
});

// This lives here (not in `common/offline/flush.test.ts`) because it builds the op with the real
// `rowPatchOp`; `common/` must not import `features/` (dependency-cruiser `common-not-features-or-app`).
describe("gateway + outbox replay for a row patch", () => {
  const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");
  const WS_1 = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
  const ROW_R = "01950000-0000-7000-8000-000000000099" as RowId;
  const PROP_1 = "01950000-0000-7000-8000-000000000098" as PropertyId;
  const AT = "2026-12-09T10:00:00.000Z";

  afterEach(async () => {
    for (const entry of await list(USER_A)) await remove(USER_A, entry.seq);
    await closeUserResources(USER_A);
  });

  it("queues an offline row-patch op with clientMutationId & baseVersion, replays once with If-Match, and notes overwrote", async () => {
    registerQueueableKind("database.patchRow");
    const accounts = createAccountDirectory(async () => ({
      accounts: [{ index: 0, userId: USER_A, email: "a@example.com", name: "A", image: null }],
    }));
    await accounts.refresh();

    let online = false;
    const captured: Array<{ headers: Headers; method: string; url: string }> = [];
    const client = createApiClient({
      accounts,
      fetch: async (input, init) => {
        if (!online) throw new TypeError("Failed to fetch");
        captured.push({ headers: new Headers(init?.headers), method: init?.method ?? "GET", url: String(input) });
        return new Response(JSON.stringify({ row: { id: ROW_R }, version: 8, overwrote: ["p1"] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const gateway = createGateway(client, { now: () => AT });
    const fakeSchema = {
      parse: vi.fn(() => {
        throw new Error("schema must not be called when queued offline");
      }),
    };

    const op = rowPatchOp({ account: 0, userId: USER_A, workspaceId: WS_1, clientMutationId: "cmid-t1" }, ROW_R, {
      props: { [PROP_1]: "offline" },
      ifMatch: 7,
    });
    const queued = await gateway.mutate(op, fakeSchema);
    expect(isQueuedOffline(queued)).toBe(true);
    expect(queued).toEqual({ status: "queued", clientMutationId: "cmid-t1" });
    expect(fakeSchema.parse).not.toHaveBeenCalled();

    const items = await list(USER_A);
    expect(items).toHaveLength(1);
    expect(items[0]?.item.baseVersion).toBe(7);
    expect(items[0]?.item.clientMutationId).toBe("cmid-t1");

    const beforeOverwrote = getPending().overwrote;
    online = true;
    const flusher = startOutboxFlusher({ client, userIds: [USER_A], now: () => AT });
    await flusher.flushNow();
    flusher.stop();

    expect(captured).toHaveLength(1);
    expect(captured[0]?.headers.get(IF_MATCH_HEADER)).toBe("7");
    expect(captured[0]?.headers.get(MUTATION_HEADER)).toBe("cmid-t1");
    expect(await list(USER_A)).toHaveLength(0);
    expect(getPending().overwrote).toBe(beforeOverwrote + 1);
  });
});
