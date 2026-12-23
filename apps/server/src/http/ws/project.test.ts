import { describe, expect, it } from "vitest";
import {
  CommentId,
  PageId,
  TeamId,
  ThreadId,
  UserId,
  WorkspaceId,
  storedCommentCreated,
  storedCommentUpdated,
  storedPageMoved,
  storedPageUpdated,
} from "@tn/core/contracts";
import type { ReplayActivityRow } from "../../db/activity-replay.ts";
import { projectEvent } from "./project.ts";

const WS = WorkspaceId.parse("00000000-0000-4000-8000-000000000001");
const USER = UserId.parse("00000000-0000-4000-8000-000000000002");
const TEAM_A = TeamId.parse("00000000-0000-4000-8000-000000000003");
const TEAM_B = TeamId.parse("00000000-0000-4000-8000-000000000004");
const TEAM_C = TeamId.parse("00000000-0000-4000-8000-000000000005");
const PAGE = PageId.parse("00000000-0000-4000-8000-000000000006");
const THREAD = ThreadId.parse("00000000-0000-4000-8000-000000000007");
const COMMENT = CommentId.parse("00000000-0000-4000-8000-000000000008");
const AT = new Date("2026-12-09T10:00:00.000Z");

function makeRow(overrides: Partial<ReplayActivityRow> = {}): ReplayActivityRow {
  return {
    seq: 10,
    workspaceId: WS,
    teamId: TEAM_A,
    fromTeamId: null,
    actorId: USER,
    actorKind: "user",
    actorClientId: null,
    clientMutationId: "mut-1",
    at: AT,
    event: storedPageUpdated(TEAM_A, { pageId: PAGE, version: 2, changed: { title: "Hello" } }),
    ...overrides,
  };
}

describe("projectEvent", () => {
  const cases: Array<{
    name: string;
    teamId: TeamId | null;
    fromTeamId: TeamId | null;
    visible: TeamId[];
    event: unknown;
    expected: "full" | "page.left" | null;
  }> = [
    {
      name: "visible team delivers full event",
      teamId: TEAM_A,
      fromTeamId: null,
      visible: [TEAM_A],
      event: storedPageUpdated(TEAM_A, { pageId: PAGE, version: 2, changed: { title: "Hi" } }),
      expected: "full",
    },
    {
      name: "hidden team drops event",
      teamId: TEAM_B,
      fromTeamId: null,
      visible: [TEAM_A],
      event: storedPageUpdated(TEAM_B, { pageId: PAGE, version: 2, changed: { title: "Secret" } }),
      expected: null,
    },
    {
      name: "null teamId drops event (no workspace-wide page events)",
      teamId: null,
      fromTeamId: null,
      visible: [TEAM_A],
      event: { v: 1, event: "page.updated", teamId: null, pageId: PAGE, version: 2, changed: { title: "NoTeam" } },
      expected: null,
    },
    {
      name: "page.moved into hidden team delivers page.left to source-only viewer",
      teamId: TEAM_B,
      fromTeamId: TEAM_A,
      visible: [TEAM_A],
      event: storedPageMoved(TEAM_B, {
        pageId: PAGE,
        fromTeamId: TEAM_A,
        parentType: "team",
        parentPageId: null,
        position: "a0",
        version: 3,
        movedIds: [PAGE],
      }),
      expected: "page.left",
    },
    {
      name: "page.moved into visible team delivers full page.moved even if source also visible",
      teamId: TEAM_B,
      fromTeamId: TEAM_A,
      visible: [TEAM_A, TEAM_B],
      event: storedPageMoved(TEAM_B, {
        pageId: PAGE,
        fromTeamId: TEAM_A,
        parentType: "team",
        parentPageId: null,
        position: "a0",
        version: 3,
        movedIds: [PAGE],
      }),
      expected: "full",
    },
    {
      name: "page.moved between two hidden teams delivers null",
      teamId: TEAM_B,
      fromTeamId: TEAM_C,
      visible: [TEAM_A],
      event: storedPageMoved(TEAM_B, {
        pageId: PAGE,
        fromTeamId: TEAM_C,
        parentType: "team",
        parentPageId: null,
        position: "a0",
        version: 3,
        movedIds: [PAGE],
      }),
      expected: null,
    },
    {
      name: "unparseable stored event returns null",
      teamId: TEAM_A,
      fromTeamId: null,
      visible: [TEAM_A],
      event: { v: 99, event: "unknown.thing" },
      expected: null,
    },
    {
      name: "visible team delivers full comment.created event",
      teamId: TEAM_A,
      fromTeamId: null,
      visible: [TEAM_A],
      event: storedCommentCreated({ teamId: TEAM_A, pageId: PAGE, threadId: THREAD, commentId: COMMENT, blockId: "b1" }),
      expected: "full",
    },
    {
      name: "hidden team drops comment.created event",
      teamId: TEAM_B,
      fromTeamId: null,
      visible: [TEAM_A],
      event: storedCommentCreated({ teamId: TEAM_B, pageId: PAGE, threadId: THREAD, commentId: COMMENT, blockId: null }),
      expected: null,
    },
    {
      name: "visible team delivers full comment.updated event",
      teamId: TEAM_A,
      fromTeamId: null,
      visible: [TEAM_A],
      event: storedCommentUpdated({ teamId: TEAM_A, pageId: PAGE, threadId: THREAD, commentId: null, change: "resolved" }),
      expected: "full",
    },
  ];

  it.each(cases)("$name", ({ teamId, fromTeamId, visible, event, expected }) => {
    const row = makeRow({ teamId, fromTeamId, event });
    const result = projectEvent(row, new Set(visible), { prev: 7, includeClientMutationId: true });
    if (expected === null) {
      expect(result).toBeNull();
    } else if (expected === "page.left") {
      expect(result).toMatchObject({
        type: "event",
        event: "page.left",
        teamId: TEAM_A,
        pageId: PAGE,
        pageIds: [PAGE],
        prev: 7,
        seq: 10,
      });
    } else {
      expect(result).not.toBeNull();
      expect(result?.event).not.toBe("page.left");
      expect(result?.prev).toBe(7);
      expect(result?.clientMutationId).toBe("mut-1");
    }
  });

  it("omits clientMutationId when includeClientMutationId is false and handles redacted page.created title", () => {
    const row = makeRow({
      event: {
        v: 1,
        event: "page.created",
        teamId: TEAM_A,
        pageId: PAGE,
        parentType: "team",
        parentPageId: null,
        position: "a0",
        version: 1,
      },
    });
    const result = projectEvent(row, new Set([TEAM_A]), { prev: 1, includeClientMutationId: false });
    expect(result).toMatchObject({ event: "page.created", title: "" });
    expect(result?.clientMutationId).toBeUndefined();
  });
});
