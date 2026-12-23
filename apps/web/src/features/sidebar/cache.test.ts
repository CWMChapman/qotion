import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageId, TeamId, UserId, ViewId, WorkspaceId } from "@tn/core/contracts";
import { readCollections, readExpanded, readSectionCollapsed, writeCollections, writeExpanded, writeSectionCollapsed } from "./cache.ts";

const ws = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const userId = UserId.parse("01950000-0000-7000-8000-000000000001");
const otherUser = UserId.parse("01950000-0000-7000-8000-000000000002");
const scope = { userId, workspaceId: ws };
const page = PageId.parse("00000000-0000-4000-8000-000000000004");
const view = ViewId.parse("00000000-0000-4000-8000-000000000011");

describe("sidebar cache", () => {
  const items = new Map<string, string>();
  beforeEach(() => {
    items.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("round-trips a collection page with its type and views", () => {
    const views = [{ id: view, name: "Default view", type: "table" as const, position: "a0" }];
    writeCollections(scope, { databaseIds: { [page]: true }, viewsByPage: { [page]: views } });
    expect(items.get(`tn:v1:sidebar-collections:${userId}:${ws}`)).toContain('"type":"collection"');
    expect(readCollections(scope)).toEqual({ databaseIds: { [page]: true }, viewsByPage: { [page]: views } });
    expect(readCollections({ userId: otherUser, workspaceId: ws })).toEqual({ databaseIds: {}, viewsByPage: {} });
  });

  it("remembers collapsed team sections per user", () => {
    const team = TeamId.parse("01950000-0000-7000-8000-000000000030");
    writeSectionCollapsed(scope, team, true);
    expect(readSectionCollapsed(scope, team)).toBe(true);
    expect(readSectionCollapsed({ userId: otherUser, workspaceId: ws }, team)).toBe(false);
    writeSectionCollapsed(scope, team, false);
    expect(readSectionCollapsed(scope, team)).toBe(false);
  });

  it("remembers opened rows per user and workspace and discards unreadable data", () => {
    writeExpanded(scope, page, true);
    expect(readExpanded(scope)).toEqual({ [page]: true });
    expect(readExpanded({ userId: otherUser, workspaceId: ws })).toEqual({});
    writeExpanded(scope, page, false);
    expect(readExpanded(scope)).toEqual({});
    items.set(`tn:v1:sidebar-expanded:${userId}:${ws}`, "{broken");
    expect(readExpanded(scope)).toEqual({});
  });
});
