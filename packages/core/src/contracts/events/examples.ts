// Example payloads shared by the /ws envelope schemas, the stored-event schemas and their fixtures' tests.
export const EX = {
  workspaceId: "01950000-0000-7000-8000-000000000010",
  teamId: "01950000-0000-7000-8000-000000000020",
  fromTeamId: "01950000-0000-7000-8000-000000000021",
  userId: "01950000-0000-7000-8000-000000000001",
  pageId: "01950000-0000-7000-8000-000000000030",
  childId: "01950000-0000-7000-8000-000000000031",
  at: "2026-12-09T11:00:00.000Z",
} as const;

export const EXAMPLE_ENVELOPE = {
  type: "event",
  seq: 42,
  prev: 41,
  at: EX.at,
  workspaceId: EX.workspaceId,
  teamId: EX.teamId,
  actor: { kind: "user", id: EX.userId },
} as const;

const PARENT = { parentType: "team", parentPageId: null } as const;

export const EXAMPLE_FIELDS = {
  "page.created": { pageId: EX.pageId, ...PARENT, title: "Roadmap", position: "a0", version: 1 },
  "page.updated": { pageId: EX.pageId, version: 2, changed: { title: "Roadmap 2027" } },
  "page.moved": {
    pageId: EX.pageId,
    fromTeamId: EX.fromTeamId,
    ...PARENT,
    position: "a1",
    version: 3,
    movedIds: [EX.pageId, EX.childId],
  },
  "page.left": { pageId: EX.pageId, pageIds: [EX.pageId, EX.childId] },
  "page.trashed": { pageId: EX.pageId, pageIds: [EX.pageId, EX.childId], ...PARENT },
  "page.restored": { pageId: EX.pageId, pageIds: [EX.pageId, EX.childId], ...PARENT, position: "a0" },
  "page.deleted": { pageId: EX.pageId, pageIds: [EX.pageId, EX.childId] },
} as const;
