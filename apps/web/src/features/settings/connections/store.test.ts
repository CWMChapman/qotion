import { ConsentId, McpConnection, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../common/api/index.ts";
import type { ConnectionsApi } from "./api.ts";
import { createConnectionsStore } from "./store.ts";

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const CTX = { account: 0, userId: USER };

function connection(n: number): McpConnection {
  return McpConnection.parse({
    consentId: `01950000-0000-7000-8000-0000000000c${n}`,
    clientId: `client-${n}`,
    clientName: `Client ${n}`,
    workspaces: [{ id: WS, name: "Design team" }],
    createdAt: "2026-12-09T10:00:00.000Z",
  });
}

const C1 = connection(1);
const C2 = connection(2);
const C3 = connection(3);

function makeApi(overrides: Partial<ConnectionsApi> = {}): ConnectionsApi {
  return {
    listConnections: vi.fn(async () => [C1, C2, C3]),
    revokeConnection: vi.fn(async () => undefined),
    updateConnection: vi.fn(async () => C1),
    ...overrides,
  };
}

async function loaded(api: ConnectionsApi) {
  const store = createConnectionsStore({ api });
  store.actions.setContext(CTX);
  await store.actions.load();
  return store;
}

describe("connections store", () => {
  it("loads the signed-in user's connections", async () => {
    const store = await loaded(makeApi());
    expect(store.getState().connections.map((c) => c.consentId)).toEqual([C1.consentId, C2.consentId, C3.consentId]);
    expect(store.getState().loading).toBe(false);
  });

  it("revoke removes the row optimistically and calls the API with the consent id", async () => {
    let release: () => void = () => undefined;
    const revokeConnection = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const store = await loaded(makeApi({ revokeConnection }));
    const pending = store.actions.revoke(C2.consentId as ConsentId);

    expect(store.getState().connections.map((c) => c.clientName)).toEqual(["Client 1", "Client 3"]);
    expect(store.getState().pendingIds).toEqual([C2.consentId]);
    expect(revokeConnection).toHaveBeenCalledWith({ ...CTX, consentId: C2.consentId });

    release();
    await pending;
    expect(store.getState().pendingIds).toEqual([]);
    expect(store.getState().connections).toHaveLength(2);
  });

  it("revoke rolls the row back to its old position when the server refuses", async () => {
    const revokeConnection = vi.fn(async () => {
      throw new ApiError("NOT_FOUND", "Connection not found", { status: 404 });
    });
    const store = await loaded(makeApi({ revokeConnection }));
    await store.actions.revoke(C2.consentId as ConsentId);

    expect(store.getState().connections.map((c) => c.clientName)).toEqual(["Client 1", "Client 2", "Client 3"]);
    expect(store.getState().pendingIds).toEqual([]);
    expect(store.getState().error).toBe("Connection not found");
  });

  it("updateConnection replaces the row with the server's answer", async () => {
    const updated = McpConnection.parse({ ...C2, workspaces: [] });
    const updateConnection = vi.fn(async () => updated);
    const store = await loaded(makeApi({ updateConnection }));
    await store.actions.updateConnection(C2.consentId, [WS]);

    expect(updateConnection).toHaveBeenCalledWith({ ...CTX, consentId: C2.consentId, workspaceIds: [WS] });
    expect(store.getState().connections[1]).toEqual(updated);
    expect(store.getState().pendingIds).toEqual([]);
  });

  it("updateConnection throws without touching the tab's error when the server refuses", async () => {
    const updateConnection = vi.fn(async () => {
      throw new ApiError("FORBIDDEN", "Not allowed", { status: 403 });
    });
    const store = await loaded(makeApi({ updateConnection }));
    await expect(store.actions.updateConnection(C2.consentId, [WS])).rejects.toThrow("Not allowed");

    expect(store.getState().error).toBeNull();
    expect(store.getState().pendingIds).toEqual([]);
    expect(store.getState().connections[1]).toEqual(C2);
  });

  it("updateConnection rejects when there is no context or no such row, so the dialog does not close", async () => {
    const api = makeApi();
    const bare = createConnectionsStore({ api });
    await expect(bare.actions.updateConnection(C1.consentId, [WS])).rejects.toThrow();

    const store = await loaded(api);
    await expect(
      store.actions.updateConnection(ConsentId.parse("01950000-0000-7000-8000-0000000000c9"), [WS]),
    ).rejects.toThrow();
    expect(api.updateConnection).not.toHaveBeenCalled();
  });
});
