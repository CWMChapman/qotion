import { PageId } from "@tn/core/contracts";
import { keyBetween } from "@tn/core/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { newId } from "../../../ids.ts";
import { createPagesPort } from "../../content/index.ts";
import { pages } from "../../content/tables.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { createWorkspaceAccess } from "../../workspaces/index.ts";
import { workspaceMembers } from "../../workspaces/tables.ts";
import {
  seedMember,
  seedTeam,
  seedTeamMember,
  seedWorkspace,
} from "../../workspaces/test-helpers.ts";
import { createRecipientAccess } from "./service.ts";

const db = getTestDb();
const pagesPort = createPagesPort(db);
const workspaceAccess = createWorkspaceAccess({ orm: db.orm });
const recipientAccess = createRecipientAccess({ pages: pagesPort, workspaces: workspaceAccess });

describe("notifications access: filterReaders", () => {
  let workspaceId: Awaited<ReturnType<typeof seedWorkspace>>["workspaceId"];
  let ownerId: Awaited<ReturnType<typeof seedWorkspace>>["userId"];
  let memberId: Awaited<ReturnType<typeof seedMember>>["userId"];
  let openPageId: PageId;
  let privatePageId: PageId;
  let trashedPageId: PageId;
  let otherWorkspacePageId: PageId;

  beforeAll(async () => {
    const ws = await seedWorkspace(db);
    workspaceId = ws.workspaceId;
    ownerId = ws.userId;
    const member = await seedMember(db, { workspaceId });
    memberId = member.userId;
    const privateTeamId = await seedTeam(db, {
      workspaceId,
      name: "Secret",
      visibility: "private",
    });
    await seedTeamMember(db, { workspaceId, teamId: privateTeamId, userId: ownerId, role: "owner" });

    const otherWs = await seedWorkspace(db);
    openPageId = PageId.parse(newId());
    privatePageId = PageId.parse(newId());
    trashedPageId = PageId.parse(newId());
    otherWorkspacePageId = PageId.parse(newId());
    const now = new Date("2026-12-09T10:00:00.000Z");

    await db.orm.insert(pages).values([
      {
        id: openPageId,
        workspaceId,
        teamId: ws.teamId,
        parentType: "team",
        parentPageId: null,
        title: "Open Page",
        position: keyBetween(null, null),
        createdBy: ownerId,
        updatedBy: ownerId,
        updatedAt: now,
      },
      {
        id: privatePageId,
        workspaceId,
        teamId: privateTeamId,
        parentType: "team",
        parentPageId: null,
        title: "Secret Page",
        position: keyBetween(null, null),
        createdBy: ownerId,
        updatedBy: ownerId,
        updatedAt: now,
      },
      {
        id: trashedPageId,
        workspaceId,
        teamId: ws.teamId,
        parentType: "team",
        parentPageId: null,
        title: "Trashed Page",
        position: keyBetween(null, null),
        createdBy: ownerId,
        updatedBy: ownerId,
        updatedAt: now,
        trashedAt: now,
        trashedBy: ownerId,
        trashedRootId: trashedPageId,
      },
      {
        id: otherWorkspacePageId,
        workspaceId: otherWs.workspaceId,
        teamId: otherWs.teamId,
        parentType: "team",
        parentPageId: null,
        title: "Other WS Page",
        position: keyBetween(null, null),
        createdBy: otherWs.userId,
        updatedBy: otherWs.userId,
        updatedAt: now,
      },
    ]);
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("excludes non-member, removed member, private-team outsider, trashed page, missing page, and other-workspace page", async () => {
    const nonMember = await seedUser(db, {
      email: `nonmember-${newId().slice(-8)}@example.test`,
      name: "Non Member",
    });
    const removed = await seedMember(db, { workspaceId });
    await db.orm
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, removed.userId),
        ),
      );

    expect(
      await recipientAccess.filterReaders(db, {
        workspaceId,
        pageId: openPageId,
        userIds: [ownerId, memberId, nonMember.id, removed.userId, ownerId],
      }),
    ).toEqual([ownerId, memberId]);

    expect(
      await recipientAccess.filterReaders(db, {
        workspaceId,
        pageId: privatePageId,
        userIds: [ownerId, memberId],
      }),
    ).toEqual([ownerId]);

    expect(
      await recipientAccess.filterReaders(db, {
        workspaceId,
        pageId: trashedPageId,
        userIds: [ownerId],
      }),
    ).toEqual([]);

    expect(
      await recipientAccess.filterReaders(db, {
        workspaceId,
        pageId: PageId.parse(newId()),
        userIds: [ownerId],
      }),
    ).toEqual([]);

    expect(
      await recipientAccess.filterReaders(db, {
        workspaceId,
        pageId: otherWorkspacePageId,
        userIds: [ownerId],
      }),
    ).toEqual([]);
  });
});
