import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { WsConnection, WsRegistryDeps } from "./registry.ts";
import { createWsRegistry } from "./registry.ts";

describe("closeUserConnections", () => {
  it("drops the old visible teams before the access reads finish", async () => {
    const userId = UserId.parse(randomUUID());
    const workspaceId = WorkspaceId.parse(randomUUID());
    const team = TeamId.parse(randomUUID());
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const access: WsRegistryDeps["access"] = {
      accessFacts: async () => {
        await gate;
        throw new Error("not used");
      },
      readablePageTeamIds: async () => [],
    };
    const registry = createWsRegistry({ access, maxSocketsPerUser: 5 });
    const conn: WsConnection = {
      id: "c1",
      userId,
      sessionId: "s1",
      workspaceId: null,
      visibleTeamIds: new Set(),
      lastSent: 0,
      lastHelloAtMs: null,
      helloTimestampsMs: [],
      inboundTimestampsMs: [],
      lastActivityAtMs: 0,
      replaying: false,
      replayBuffer: [],
      closed: false,
      send: () => undefined,
      close: () => undefined,
      ping: () => undefined,
    };
    registry.add(conn);
    registry.joinWorkspace(conn, workspaceId, [team]);
    expect(conn.visibleTeamIds.has(team)).toBe(true);

    const pending = registry.closeUserConnections(userId, workspaceId).catch(() => undefined);
    expect(conn.visibleTeamIds.size).toBe(0);
    release();
    await pending;
  });
});
