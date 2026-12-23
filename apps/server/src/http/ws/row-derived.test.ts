import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { CollectionId, PageId, TeamId, WorkspaceId } from "@tn/core/contracts";
import { deliverNotice } from "./notices.ts";
import type { WsConnection } from "./registry.ts";

describe("deliverNotice row.derived", () => {
  it("reaches only open sockets of the workspace that can see the row's team", () => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    const teamId = TeamId.parse(randomUUID());
    const msg = { kind: "notice", notice: "row.derived", workspaceId, teamId, collectionId: CollectionId.parse(randomUUID()), rowId: PageId.parse(randomUUID()) } as const;
    const conn = (over: Partial<WsConnection>) =>
      ({ workspaceId, visibleTeamIds: new Set([teamId]), closed: false, send: vi.fn(), ...over }) as unknown as WsConnection;
    const member = conn({});
    const outsiders = [conn({ visibleTeamIds: new Set() }), conn({ workspaceId: WorkspaceId.parse(randomUUID()) }), conn({ closed: true })];

    deliverNotice([member, ...outsiders], msg);

    expect(member.send).toHaveBeenCalledWith({ type: "notice", notice: "row.derived", workspaceId, collectionId: msg.collectionId, rowId: msg.rowId });
    for (const other of outsiders) expect(other.send).not.toHaveBeenCalled();
  });
});
