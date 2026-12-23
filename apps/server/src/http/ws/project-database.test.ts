import { describe, expect, it, vi } from "vitest";
import {
  CollectionId,
  PageId,
  PropertyId,
  RowId,
  TeamId,
  UserId,
  ViewId,
  WORKSPACE_WIDE_EVENTS,
  WorkspaceId,
  storedCollectionUpdated,
  storedPropertyCreated,
  storedPropertyDeleted,
  storedPropertyUpdated,
  storedRowCreated,
  storedRowUpdated,
  storedViewCreated,
  storedViewDeleted,
  storedViewUpdated,
} from "@tn/core/contracts";
import type { ReplayActivityRow } from "../../db/activity-replay.ts";
import { projectEvent } from "./project.ts";

const WS = WorkspaceId.parse("00000000-0000-4000-8000-000000000001");
const USER = UserId.parse("00000000-0000-4000-8000-000000000002");
const DB_TEAM = TeamId.parse("00000000-0000-4000-8000-000000000003");
const HOST_TEAM = TeamId.parse("00000000-0000-4000-8000-000000000004");
const COL = CollectionId.parse("00000000-0000-4000-8000-000000000010");
const ROW = RowId.parse("00000000-0000-4000-8000-000000000011");
const PROP = PropertyId.parse("00000000-0000-4000-8000-000000000012");
const VIEW = ViewId.parse("00000000-0000-4000-8000-000000000013");
const HOST_PAGE = PageId.parse("00000000-0000-4000-8000-000000000014");
const AT = new Date("2026-12-09T10:00:00.000Z");

const M4_EVENT_NAMES = [
  "row.created",
  "row.updated",
  "property.created",
  "property.updated",
  "property.deleted",
  "view.created",
  "view.updated",
  "view.deleted",
  "collection.updated",
] as const;

function makeRow(overrides: Partial<ReplayActivityRow> = {}): ReplayActivityRow {
  return {
    seq: 20,
    workspaceId: WS,
    teamId: DB_TEAM,
    fromTeamId: null,
    actorId: USER,
    actorKind: "user",
    actorClientId: null,
    clientMutationId: "mut-m4-1",
    at: AT,
    event: storedRowCreated(DB_TEAM, { collectionId: COL, rowId: ROW, version: 1 }),
    ...overrides,
  };
}

describe("projectEvent (database events)", () => {
  const ownDbCases = [
    {
      name: "row.created",
      event: storedRowCreated(DB_TEAM, { collectionId: COL, rowId: ROW, version: 1 }),
      expectedEvent: "row.created",
    },
    {
      name: "row.updated",
      event: storedRowUpdated(DB_TEAM, {
        collectionId: COL,
        rowId: ROW,
        version: 2,
        changed: { [PROP]: [{ text: "Done" }] },
      }),
      expectedEvent: "row.updated",
    },
    {
      name: "property.created",
      event: storedPropertyCreated(DB_TEAM, {
        collectionId: COL,
        propertyId: PROP,
        version: 1,
        collectionVersion: 2,
        valuesConverted: false,
      }),
      expectedEvent: "property.created",
    },
    {
      name: "property.updated",
      event: storedPropertyUpdated(DB_TEAM, {
        collectionId: COL,
        propertyId: PROP,
        version: 2,
        collectionVersion: 3,
        valuesConverted: true,
      }),
      expectedEvent: "property.updated",
    },
    {
      name: "property.deleted",
      event: storedPropertyDeleted(DB_TEAM, {
        collectionId: COL,
        propertyId: PROP,
        collectionVersion: 4,
      }),
      expectedEvent: "property.deleted",
    },
    {
      name: "own view.created",
      event: storedViewCreated(DB_TEAM, {
        collectionId: COL,
        viewId: VIEW,
        hostPageId: null,
        version: 1,
      }),
      expectedEvent: "view.created",
    },
    {
      name: "own view.updated",
      event: storedViewUpdated(DB_TEAM, {
        collectionId: COL,
        viewId: VIEW,
        hostPageId: null,
        version: 2,
      }),
      expectedEvent: "view.updated",
    },
    {
      name: "own view.deleted",
      event: storedViewDeleted(DB_TEAM, {
        collectionId: COL,
        viewId: VIEW,
        hostPageId: null,
      }),
      expectedEvent: "view.deleted",
    },
    {
      name: "collection.updated",
      event: storedCollectionUpdated(DB_TEAM, {
        collectionId: COL,
        version: 2,
        description: "Team tasks",
      }),
      expectedEvent: "collection.updated",
    },
  ];

  it.each(ownDbCases)("own $name projects for DB-team members and returns null for non-members", ({ event, expectedEvent }) => {
    const row = makeRow({ teamId: DB_TEAM, event });

    const delivered = projectEvent(row, new Set([DB_TEAM]), { prev: 19, includeClientMutationId: true });
    expect(delivered).toMatchObject({
      type: "event",
      event: expectedEvent,
      teamId: DB_TEAM,
      seq: 20,
      prev: 19,
      clientMutationId: "mut-m4-1",
    });

    const hidden = projectEvent(row, new Set([HOST_TEAM]), { prev: 19 });
    expect(hidden).toBeNull();
  });

  const linkedViewCases = [
    {
      name: "linked view.created",
      event: storedViewCreated(HOST_TEAM, {
        collectionId: COL,
        viewId: VIEW,
        hostPageId: HOST_PAGE,
        version: 1,
      }),
      expectedEvent: "view.created",
    },
    {
      name: "linked view.updated",
      event: storedViewUpdated(HOST_TEAM, {
        collectionId: COL,
        viewId: VIEW,
        hostPageId: HOST_PAGE,
        version: 2,
      }),
      expectedEvent: "view.updated",
    },
    {
      name: "linked view.deleted",
      event: storedViewDeleted(HOST_TEAM, {
        collectionId: COL,
        viewId: VIEW,
        hostPageId: HOST_PAGE,
      }),
      expectedEvent: "view.deleted",
    },
  ];

  it.each(linkedViewCases)(
    "$name (team = host team) projects to null for DB-team-only member and to event for host-team member",
    ({ event, expectedEvent }) => {
      const row = makeRow({ teamId: HOST_TEAM, event });

      const dbOnlyResult = projectEvent(row, new Set([DB_TEAM]), { prev: 19 });
      expect(dbOnlyResult).toBeNull();

      const hostMemberResult = projectEvent(row, new Set([HOST_TEAM]), { prev: 19 });
      expect(hostMemberResult).toMatchObject({
        type: "event",
        event: expectedEvent,
        teamId: HOST_TEAM,
        collectionId: COL,
        viewId: VIEW,
        hostPageId: HOST_PAGE,
      });
    },
  );

  it("drops unknown stored events and invokes onInvalid", () => {
    const onInvalid = vi.fn();
    const row = makeRow({ event: { v: 1, event: "database.mystery", teamId: DB_TEAM } });
    expect(projectEvent(row, new Set([DB_TEAM]), { onInvalid })).toBeNull();
    expect(onInvalid).toHaveBeenCalledOnce();
  });

  it("never includes any database event name in WORKSPACE_WIDE_EVENTS", () => {
    for (const name of M4_EVENT_NAMES) {
      expect(WORKSPACE_WIDE_EVENTS).not.toContain(name);
    }
  });
});
