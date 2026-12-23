import { PageEvent, PageId, TeamId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { applyEventToPages } from "./events.ts";
import { fromCreated } from "./tree.ts";
import type { PendingMap } from "./types.ts";

const id = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function created(extra: Record<string, unknown>): PageEvent {
  return PageEvent.parse({
    type: "event",
    seq: 2,
    prev: 1,
    at: "2026-12-10T11:00:00.000Z",
    workspaceId: id(10),
    teamId: id(20),
    actor: { kind: "user", id: id(1) },
    event: "page.created",
    pageId: id(30),
    parentType: "team",
    parentPageId: null,
    title: "Par (copy)",
    position: "a1",
    version: 1,
    ...extra,
  });
}

/** The tree's joined teams: one with a page, one empty. id(22) is not joined. */
const joined = [{ id: TeamId.parse(id(20)) }, { id: TeamId.parse(id(21)) }];

function ownWrite(kind: "create" | "move", page: number): PendingMap {
  const entry = { clientMutationId: id(90), kind, pageId: PageId.parse(id(page)), previous: {} };
  return new Map([[id(90), entry]]);
}

/** A tree that already lists another page of the same team. */
function knownTeam() {
  const event = created({ pageId: id(31) });
  if (event.event !== "page.created") throw new Error("not a create");
  return { [PageId.parse(id(31))]: fromCreated(event) };
}

describe("applyEventToPages page.created", () => {
  it("asks for a reload only when the new page already has sub-pages", () => {
    const withKids = applyEventToPages({ pages: knownTeam(), teams: joined, event: created({ hasChildren: true }), pending: new Map() });
    expect(withKids?.reload).toBe(true);
    expect(Object.keys(withKids?.pages ?? {})).toEqual([id(31), id(30)]);
    expect(applyEventToPages({ pages: knownTeam(), teams: joined, event: created({}), pending: new Map() })?.reload).toBe(false);
  });

  it("drops a page of a team the tree does not list, without a reload", () => {
    const result = applyEventToPages({ pages: knownTeam(), teams: joined, event: created({ teamId: id(22) }), pending: new Map() });
    expect(result?.reload).toBe(false);
    expect(Object.keys(result?.pages ?? {})).toEqual([id(31)]);
  });

  it("applies the user's own create into an empty joined team without a reload", () => {
    const pending = ownWrite("create", 40);
    const event = created({ teamId: id(21), clientMutationId: id(90) });
    const result = applyEventToPages({ pages: knownTeam(), teams: joined, event, pending });
    expect(result?.reload).toBe(false);
    expect(Object.keys(result?.pages ?? {})).toEqual([id(31), id(30)]);
  });
});

function moved(extra: Record<string, unknown>): PageEvent {
  return created({ event: "page.moved", pageId: id(31), movedIds: [id(31)], fromTeamId: id(20), version: 2, ...extra });
}

describe("applyEventToPages page.moved across teams", () => {
  it("reloads for a page moved into a joined team from outside the tree, not otherwise", () => {
    const inbound = moved({ pageId: id(50), movedIds: [id(50)], teamId: id(21) });
    expect(applyEventToPages({ pages: knownTeam(), teams: joined, event: inbound, pending: new Map() })?.reload).toBe(true);
    const elsewhere = moved({ pageId: id(50), movedIds: [id(50)], teamId: id(22) });
    expect(applyEventToPages({ pages: knownTeam(), teams: joined, event: elsewhere, pending: new Map() })?.reload).toBe(false);
  });

  it("removes a page moved to an unlisted team, and keeps one the user moved to an empty joined team", () => {
    const out = applyEventToPages({ pages: knownTeam(), teams: joined, event: moved({ teamId: id(22) }), pending: new Map() });
    expect(out).toEqual({ pages: {}, reload: false });
    const pending = ownWrite("move", 31);
    const event = moved({ teamId: id(21), clientMutationId: id(90) });
    const own = applyEventToPages({ pages: knownTeam(), teams: joined, event, pending });
    expect(own?.reload).toBe(false);
    expect(own?.pages[PageId.parse(id(31))]?.teamId).toBe(id(21));
  });
});
