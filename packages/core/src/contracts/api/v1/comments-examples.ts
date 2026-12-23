// Examples shared by the comment contracts' `.meta`.
export const EX = {
  user: "01950000-0000-7000-8000-000000000001",
  page: "01950000-0000-7000-8000-000000000030",
  thread: "01950000-0000-7000-8000-000000000a01",
  comment: "01950000-0000-7000-8000-000000000a02",
  at: "2026-12-09T11:00:00.000Z",
} as const;

export const THREAD_EXAMPLE = {
  id: EX.thread,
  pageId: EX.page,
  blockId: null,
  anchor: { v: 1, kind: "page" },
  createdBy: EX.user,
  createdAt: EX.at,
  lastActivityAt: EX.at,
  resolvedAt: null,
  resolvedBy: null,
  version: 0,
  comments: [],
};

export const BODY_EXAMPLE = { v: 1, spans: [{ type: "text", text: "Looks good to me" }] } as const;

export const REL_POS_EXAMPLE = { fmt: "y13", b64: "AAABBBCCC" } as const;
