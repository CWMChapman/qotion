import {
  NotificationPayload,
  type CommentId,
  type NotificationId,
  type NotificationItem,
  type PageId,
  type UserId,
  type WorkspaceId,
} from "@tn/core/contracts";
import type { Db } from "../../../db/client.ts";
import { blockExcerptKey } from "../../content/index.ts";
import { assignedFields } from "./assigned.ts";
import { collectBatchIds, filterReadablePageIds, type PagedPayload } from "./batch.ts";
import { isInviteRow, renderInviteRows } from "./invite-render.ts";
import type { NotificationRow } from "./repo.ts";
import type { CommentExcerptRead, InboxRenderDeps, PageMetaRead, PropertySchemaRead } from "./render-types.ts";
import { renderTeamRows, resolveActor } from "./team-render.ts";

export type { CommentExcerptRead, InboxRenderDeps, PageMetaRead, PropertySchemaRead } from "./render-types.ts";

const EXCERPT_MAX = 200;
const TITLE_MAX = 2_000;

/** A row about a page; team notices have none and render separately. */
type PagedRow = NotificationRow & { pageId: PageId };

interface RenderContext {
  workspaceSlug: string;
  pagesMeta: Map<PageId, PageMetaRead>;
  comments: Map<CommentId, CommentExcerptRead | null>;
  memberIds: Set<UserId>;
  users: Map<UserId, string>;
  schemas: Map<string, PropertySchemaRead[]>;
  blockExcerpts: Map<string, string>;
}

function buildBaseItem(opts: {
  row: PagedRow;
  actorId: UserId | null;
  pageTitle: string;
  ctx: RenderContext;
}) {
  return {
    id: opts.row.id,
    createdAt: opts.row.createdAt.toISOString(),
    readAt: opts.row.readAt === null ? null : opts.row.readAt.toISOString(),
    workspaceSlug: opts.ctx.workspaceSlug,
    actor: resolveActor(opts.actorId, opts.ctx),
    page: { id: opts.row.pageId, title: opts.pageTitle.slice(0, TITLE_MAX) },
    team: null,
  };
}

function renderUnknownRow(
  row: PagedRow,
  pageTitle: string,
  workspaceSlug: string,
): NotificationItem {
  return {
    id: row.id,
    type: "unknown",
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt === null ? null : row.readAt.toISOString(),
    workspaceSlug,
    actor: null,
    page: { id: row.pageId, title: pageTitle.slice(0, TITLE_MAX) },
    team: null,
    blockId: null,
    threadId: null,
    commentId: null,
    excerpt: null,
    statusChange: null,
  };
}

function renderStatusChange(
  payload: Extract<NotificationPayload, { type: "status_change" }>,
  collectionId: string | null,
  ctx: RenderContext,
) {
  const schemas = collectionId === null ? undefined : ctx.schemas.get(collectionId);
  const prop = schemas?.find((s) => s.id === payload.propertyId);
  const to =
    payload.toOptionId === null
      ? null
      : (prop?.options.find((o) => o.id === payload.toOptionId)?.name ?? null);
  return {
    propertyName: (prop?.name ?? "Status").slice(0, 200),
    from: null,
    to: to === null ? null : to.slice(0, 200),
  };
}

function renderMention(
  base: ReturnType<typeof buildBaseItem>,
  payload: Extract<NotificationPayload, { type: "mention" }>,
  ctx: RenderContext,
): NotificationItem | null {
  const comment = payload.commentId === null ? null : (ctx.comments.get(payload.commentId) ?? null);
  if (payload.commentId !== null && comment === null) return null;
  const blockText = payload.blockId === null ? undefined : ctx.blockExcerpts.get(blockExcerptKey({ pageId: base.page.id, blockId: payload.blockId }));
  return {
    ...base,
    type: "mention",
    blockId: payload.blockId,
    threadId: payload.threadId,
    commentId: payload.commentId,
    excerpt: (comment?.excerpt ?? blockText)?.slice(0, EXCERPT_MAX) ?? null,
    statusChange: null,
  };
}

function renderKnownRow(
  row: PagedRow,
  payload: PagedPayload,
  ctx: RenderContext,
): NotificationItem | null {
  const pageMeta = ctx.pagesMeta.get(row.pageId);
  if (pageMeta === undefined) return null;
  const base = buildBaseItem({
    row,
    actorId: payload.actorId,
    pageTitle: pageMeta.title,
    ctx,
  });

  if (payload.type === "comment") {
    const comment = ctx.comments.get(payload.commentId) ?? null;
    if (comment === null) return null;
    return {
      ...base,
      type: "comment",
      blockId: payload.blockId,
      threadId: payload.threadId,
      commentId: payload.commentId,
      excerpt: comment.excerpt.slice(0, EXCERPT_MAX),
      statusChange: null,
    };
  }

  if (payload.type === "mention") return renderMention(base, payload, ctx);
  if (payload.type === "person_assigned") return { ...base, ...assignedFields(ctx.schemas.get(pageMeta.collectionId ?? ""), payload.propertyId) };

  return {
    ...base,
    type: "status_change",
    blockId: null,
    threadId: null,
    commentId: null,
    excerpt: null,
    statusChange: renderStatusChange(payload, pageMeta.collectionId, ctx),
  };
}

interface RenderPass {
  db: Pick<Db, "orm">;
  deps: InboxRenderDeps;
  opts: { workspaceId: WorkspaceId; userId: UserId; rows: readonly NotificationRow[]; withInvites?: boolean };
  out: Map<NotificationId, NotificationItem>;
}

async function mergeInviteRows(pass: RenderPass): Promise<void> {
  const { db, deps, opts, out } = pass;
  if (opts.withInvites !== true) return;
  const rows = opts.rows.filter(isInviteRow);
  if (rows.length === 0) return;
  const invites = await renderInviteRows(db, deps, { ...opts, rows });
  for (const [id, item] of invites) out.set(id, item);
}

async function renderPagedInto(pass: RenderPass): Promise<void> {
  const { db, deps, opts, out } = pass;
  const readablePages = await filterReadablePageIds(db, deps, opts);
  const readableRows = opts.rows.filter((r): r is PagedRow => r.pageId !== null && readablePages.has(r.pageId));
  if (readableRows.length === 0) return;

  const [wsRow, pagesMeta] = await Promise.all([
    deps.getWorkspaceRow(db, opts.workspaceId),
    deps.getPagesMeta(db, { workspaceId: opts.workspaceId, pageIds: [...readablePages] }),
  ]);
  if (wsRow === null) return;

  const batch = collectBatchIds(readableRows, pagesMeta);
  const [commentEntries, memberList, userRows, schemaEntries, blockExcerpts] = await Promise.all([
    Promise.all(
      batch.commentIds.map(async (commentId) => [
        commentId,
        await deps.getCommentForNotification(db, { workspaceId: opts.workspaceId, commentId }),
      ] as const),
    ),
    deps.listMemberIds(db, opts.workspaceId),
    batch.actorIds.length === 0 ? Promise.resolve([]) : deps.getUsersByIds(db, batch.actorIds),
    Promise.all(
      batch.collectionIds.map(async (collectionId) => [
        collectionId,
        await deps.getPropertySchemas(db, { workspaceId: opts.workspaceId, collectionId }),
      ] as const),
    ),
    deps.getBlockExcerpts(db, { workspaceId: opts.workspaceId, refs: batch.blockRefs }),
  ]);

  const ctx: RenderContext = {
    workspaceSlug: wsRow.slug,
    pagesMeta,
    comments: new Map(commentEntries),
    memberIds: new Set(memberList),
    users: new Map(userRows.map((u) => [u.id, u.name])),
    schemas: new Map(schemaEntries),
    blockExcerpts,
  };

  for (const row of readableRows) {
    const pageMeta = pagesMeta.get(row.pageId);
    if (pageMeta === undefined) continue;
    const payload = batch.parsedPayloads.get(row.id) ?? null;
    const item = payload === null ? renderUnknownRow(row, pageMeta.title, wsRow.slug) : renderKnownRow(row, payload, ctx);
    if (item !== null) out.set(row.id, item);
  }
}

/**
 * Resolves notification rows into API `NotificationItem`s after checking page readability,
 * source comment existence, and workspace-member display names. Invite notices are left out unless
 * `withInvites` is set, so an old client never meets a type it does not know (ADR 0013).
 */
export async function renderNotifications(
  db: Pick<Db, "orm">,
  deps: InboxRenderDeps,
  opts: { workspaceId: WorkspaceId; userId: UserId; rows: readonly NotificationRow[]; withInvites?: boolean },
): Promise<Map<NotificationId, NotificationItem>> {
  const out = await renderTeamRows(db, deps, opts);
  const pass: RenderPass = { db, deps, opts, out };
  await mergeInviteRows(pass);
  await renderPagedInto(pass);
  return out;
}
