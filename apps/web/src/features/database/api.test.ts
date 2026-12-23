import { type CollectionId, type PropertyId, type RowId, type UserId, type ViewId, type WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import type { MutationOp } from "../../common/api/index.ts";
import { DB_MUTATION_KINDS, ROW_PATCH_KIND, type ApiScope, type WriteCall, createDatabaseApi, rowPatchOp } from "./api.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope: ApiScope = { account: 2, userId: uid(1) as UserId, workspaceId: uid(2) as WorkspaceId };
const COLLECTION = uid(3) as CollectionId;
const ROW = uid(4) as RowId;
const PROP = uid(5) as PropertyId;
const VIEW = uid(6) as ViewId;
const w: WriteCall = { ...scope, clientMutationId: "cmid-1" };

function fake(reply: unknown = {}) {
  const ops: MutationOp[] = [];
  const gets: string[] = [];
  const api = createDatabaseApi(() => ({
    client: {
      get: (path) => {
        gets.push(path);
        return Promise.resolve((typeof reply === "function" ? reply(path) : reply) as never);
      },
    },
    gateway: {
      mutate: (op) => {
        ops.push(op);
        return Promise.resolve(reply as never);
      },
    },
  }));
  return { api, ops, gets };
}

describe("database api writes", () => {
  it("every route sends one of the DB_MUTATION_KINDS, op.clientMutationId, and no clientMutationId in the body", async () => {
    const { api, ops } = fake();
    const writes: Array<() => Promise<unknown>> = [
      () => api.createCollection(w, { parent: { type: "team", teamId: uid(9) as never }, inline: false }),
      () => api.patchCollection(w, COLLECTION, "d"),
      () => api.createRow(w, COLLECTION, { props: {} }),
      () => api.patchRow(w, ROW, { props: { [PROP]: 1 }, ifMatch: 3 }),
      () => api.moveRow(w, ROW, { move: { afterRowId: ROW, beforeRowId: null } }),
      () => api.createProperty(w, COLLECTION, { name: "n", type: "text" }),
      () => api.putProperty(w, PROP, { doc: { name: "n", type: "text", config: {} }, ifMatch: 2 }),
      () => api.deleteProperty(w, PROP),
      () => api.moveProperty(w, PROP, null),
      () => api.createView(w, COLLECTION, { name: "v", type: "table" }),
      () => api.putView(w, VIEW, { config: {}, ifMatch: 4 }),
      () => api.moveView(w, VIEW, null),
      () => api.duplicateView(w, VIEW),
      () => api.deleteView(w, VIEW),
      () => api.duplicateRow(w, ROW),
      () => api.trashRow(w, ROW),
      () => api.restoreRow(w, ROW),
      () => api.duplicateCollection(w, COLLECTION),
      () => api.trashCollection(w, COLLECTION),
      () => api.restoreCollection(w, COLLECTION),
      async () => api.setRowCover?.(w, ROW, null),
      async () => api.setRowIcon?.(w, ROW, "x"),
      async () => api.templates?.create(w, COLLECTION),
      async () => api.templates?.duplicate(w, COLLECTION, ROW as never),
      async () => api.templates?.remove(w, COLLECTION, ROW as never),
      async () => api.templates?.setDefault(w, COLLECTION, { templateId: null, scope: "all" }),
      async () => api.templates?.move(w, COLLECTION, { templateId: ROW as never, afterTemplateId: null }),
    ];
    for (const write of writes) await write();
    expect(ops.map((o) => o.kind)).toEqual([...DB_MUTATION_KINDS]);
    for (const op of ops) {
      expect(op.clientMutationId).toBe("cmid-1");
      expect(JSON.stringify(op.body)).not.toContain("clientMutationId");
      expect(op.workspaceId).toBe(scope.workspaceId);
      expect(op.path.startsWith(`/api/v1/workspaces/${scope.workspaceId}/`)).toBe(true);
    }
  });

  it("DELETE bodies are {} and the trash route is the page trash route", async () => {
    const { api, ops } = fake();
    await api.deleteProperty(w, PROP);
    await api.deleteView(w, VIEW);
    await api.trashRow(w, ROW);
    expect(ops.filter((o) => o.method === "DELETE").map((o) => o.body)).toEqual([{}, {}]);
    const trash = ops.find((o) => o.kind === "database.trashRow");
    expect(trash?.method).toBe("POST");
    expect(trash?.path).toBe(`/api/v1/workspaces/${scope.workspaceId}/pages/${ROW}/trash`);
    expect(trash?.body).toEqual({});
  });

  it("patchRow carries ifMatch and kind database.patchRow; PUTs carry ifMatch too", async () => {
    const { api, ops } = fake();
    await api.patchRow(w, ROW, { props: { [PROP]: 1 }, ifMatch: 7 });
    await api.putView(w, VIEW, { config: {}, ifMatch: 9 });
    await api.putProperty(w, PROP, { doc: { name: "n", type: "text", config: {} }, ifMatch: 2 });
    expect(ops[0]).toMatchObject({ kind: ROW_PATCH_KIND, method: "PATCH", ifMatch: 7, path: `/api/v1/workspaces/${scope.workspaceId}/rows/${ROW}`, body: { props: { [PROP]: 1 } } });
    expect(ops[1]?.ifMatch).toBe(9);
    expect(ops[2]?.ifMatch).toBe(2);
    expect(rowPatchOp(w, ROW, { props: { [PROP]: 1 }, ifMatch: 7 })).toEqual(ops[0]);
    expect(ROW_PATCH_KIND).toBe("database.patchRow");
    expect(DB_MUTATION_KINDS).toContain(ROW_PATCH_KIND);
  });

  it("writes without an If-Match omit ifMatch", async () => {
    const { api, ops } = fake();
    await api.createRow(w, COLLECTION, {});
    expect(ops[0] !== undefined && "ifMatch" in ops[0]).toBe(false);
  });
});

describe("database api reads", () => {
  it("fetchAllRows follows nextCursor until it ends", async () => {
    const { api, gets } = fake((path: string) =>
      path.includes("cursor=c1") ? { rows: [{ id: "b" }], nextCursor: null, truncated: false } : { rows: [{ id: "a" }], nextCursor: "c1", truncated: false },
    );
    const all = await api.fetchAllRows(scope, COLLECTION);
    expect(all.rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(all.truncated).toBe(false);
    expect(gets[0]).toContain(`/collections/${COLLECTION}/rows?limit=1000`);
    expect(gets[1]).toContain("cursor=c1");
  });

  it("fetchAllRows stops at the 5,000-row cap and reports truncation", async () => {
    const thousand = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
    let n = 0;
    const { api, gets } = fake(() => ({ rows: thousand, nextCursor: `c${++n}`, truncated: false }));
    const all = await api.fetchAllRows(scope, COLLECTION);
    expect(all.rows).toHaveLength(5000);
    expect(all.truncated).toBe(true);
    expect(gets).toHaveLength(5);
  });

  it("fetchRows chunks ids by 100 and fetchBundle passes viewId", async () => {
    const { api, gets } = fake({ rows: [], nextCursor: null, truncated: false });
    const ids = Array.from({ length: 150 }, (_, i) => uid(100 + i) as RowId);
    await api.fetchRows(scope, COLLECTION, ids);
    expect(gets).toHaveLength(2);
    await api.fetchBundle(scope, COLLECTION, { viewId: VIEW });
    expect(gets[2]).toBe(`/api/v1/workspaces/${scope.workspaceId}/collections/${COLLECTION}?viewId=${VIEW}`);
    await api.listCollections(scope, { q: "ta", limit: 5 });
    expect(gets[3]).toBe(`/api/v1/workspaces/${scope.workspaceId}/collections?q=ta&limit=5`);
  });
});
