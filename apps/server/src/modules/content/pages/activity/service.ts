import {
  PropertyId,
  UserId,
  parseStoredEvent,
  type ActivityActor,
  type ActivityItem,
  type PageActivity,
  type PageActivityQuery,
  type PageId,
  type StoredEvent,
  type WorkspaceId,
} from "@tn/core/contracts";
import { listActivityForTarget, type ActivityRecord } from "../../../../db/activity-read.ts";
import type { Db } from "../../../../db/client.ts";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { scopedRead } from "../../../../db/scoped.ts";
import { op, type Op } from "../../../workspaces/index.ts";
import { listPropertyNamesByIds } from "../../properties/repo.ts";
import { userOnly, type OpSupport } from "../op-support.ts";

/** The default page size of the activity list (the contract's `limit` default). */
export const ACTIVITY_DEFAULT_LIMIT = 50;

/** Housekeeping verbs and reorders, which are not a person's edit. */
const HIDDEN_VERBS = ["thread.anchors_healed", "row.move"] as const;

export type PageActivityInput = PageActivityQuery & { pageId: PageId };

export type PageActivityServiceDeps = {
  db: Db;
  /** Only `pageFacts`: an unknown, foreign or invisible page is NOT_FOUND. */
  pages: Pick<OpSupport, "pageFacts">;
  /** Same signature as identity's `getUsersByIds`; called for user and agent actors only. */
  getUsersByIds: (db: Db, ids: UserId[]) => Promise<ReadonlyArray<{ id: UserId; name: string }>>;
  /** Resolves OAuth client ids and `pat:<tokenId>` values to display names; unknown ids are absent. */
  clientNames: (clientIds: string[]) => Promise<Map<string, string>>;
  /** Ids of the comments on a page; the comments module owns the query. */
  pageCommentIds: (workspaceId: WorkspaceId, pageId: PageId) => Promise<string[]>;
  /** Quoted page text per comment id (range and block comments of this page); also the comments module's. */
  commentQuotes: (ctx: ServiceCtx, pageId: PageId, commentIds: string[]) => Promise<Map<string, string>>;
};

type Names = {
  users: Map<string, string>;
  clients: Map<string, string>;
  properties: Map<PropertyId, string>;
  quotes: Map<string, string>;
};

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function tryParseEvent(raw: unknown): StoredEvent | null {
  try {
    return parseStoredEvent(raw);
  } catch {
    return null;
  }
}

function collectPropertyIds(rows: readonly ActivityRecord[]): PropertyId[] {
  const out = new Set<PropertyId>();
  for (const row of rows) {
    const ev = tryParseEvent(row.event);
    if (ev?.event !== "row.updated" || ev.changed === undefined) continue;
    for (const key of Object.keys(ev.changed)) {
      const parsed = PropertyId.safeParse(key);
      if (parsed.success) out.add(parsed.data);
    }
  }
  return [...out];
}

/** Names for the rows' actors and changed properties. System rows are skipped before any user lookup. */
async function resolveNames(
  deps: PageActivityServiceDeps,
  ctx: ServiceCtx,
  { pageId, rows }: { pageId: PageId; rows: readonly ActivityRecord[] },
): Promise<Names> {
  const userIds = unique(rows.filter((row) => row.actorKind !== "system").map((row) => row.actorId));
  const clientIds = unique(
    rows.flatMap((row) => (row.actorKind === "agent" && row.actorClientId !== null ? [row.actorClientId] : [])),
  );
  const uniquePropIds = collectPropertyIds(rows);
  const commentIds = rows.flatMap((row) => (row.verb === "comment.created" ? [row.targetId] : []));
  const [users, clients, properties, quotes] = await Promise.all([
    userIds.length === 0 ? [] : deps.getUsersByIds(deps.db, userIds.map((id) => UserId.parse(id))),
    clientIds.length === 0 ? new Map<string, string>() : deps.clientNames(clientIds),
    uniquePropIds.length === 0 ? new Map<PropertyId, string>() : listPropertyNamesByIds(scopedRead(deps.db.orm, ctx.workspaceId), uniquePropIds),
    commentIds.length === 0 ? new Map<string, string>() : deps.commentQuotes(ctx, pageId, commentIds),
  ]);
  return { users: new Map(users.map((user) => [user.id, user.name])), clients, properties, quotes };
}

function toActor(row: ActivityRecord, names: Names): ActivityActor {
  if (row.actorKind === "system") return { kind: "system", userId: null, name: null, clientName: null };
  const clientName = row.actorKind === "agent" && row.actorClientId !== null ? (names.clients.get(row.actorClientId) ?? null) : null;
  return {
    kind: row.actorKind,
    userId: UserId.parse(row.actorId),
    name: names.users.get(row.actorId) ?? null,
    clientName,
  };
}

function changedFieldsOf(row: ActivityRecord, names: Names): string[] | undefined {
  const ev = tryParseEvent(row.event);
  if (ev === null) return undefined;
  if (ev.event === "page.updated") {
    const keys = Object.keys(ev.changed);
    return keys.length > 0 ? keys : undefined;
  }
  if (ev.event === "row.updated" && ev.changed !== undefined) {
    const out = Object.keys(ev.changed).map((key) => {
      const parsed = PropertyId.safeParse(key);
      return parsed.success ? (names.properties.get(parsed.data) ?? key) : key;
    });
    return out.length > 0 ? out : undefined;
  }
  return undefined;
}

function toItem(row: ActivityRecord, names: Names): ActivityItem {
  const changed = changedFieldsOf(row, names);
  const quote = row.verb === "comment.created" ? names.quotes.get(row.targetId) : undefined;
  return {
    seq: row.seq,
    at: row.at.toISOString(),
    verb: row.verb,
    actor: toActor(row, names),
    ...(changed === undefined ? {} : { changed }),
    ...(quote === undefined ? {} : { quote }),
  };
}

function listPageActivityOp(deps: PageActivityServiceDeps): Op<PageActivityInput, PageActivity> {
  return op(
    "page.read",
    (ctx, input) => deps.pages.pageFacts(ctx, input.pageId),
    userOnly(async (ctx, input) => {
      const limit = input.limit ?? ACTIVITY_DEFAULT_LIMIT;
      const rows = await listActivityForTarget(deps.db, {
        workspaceId: ctx.workspaceId,
        targetTypes: ["page", "row"],
        targetId: input.pageId,
        ...(input.before === undefined ? {} : { before: input.before }),
        limit: limit + 1,
        excludeVerbs: HIDDEN_VERBS,
        commentIds: await deps.pageCommentIds(ctx.workspaceId, input.pageId),
      });
      const shown = rows.slice(0, limit);
      const last = shown.at(-1);
      const names = await resolveNames(deps, ctx, { pageId: input.pageId, rows: shown });
      return {
        items: shown.map((row) => toItem(row, names)),
        nextBefore: rows.length > limit && last !== undefined ? last.seq : null,
      };
    }),
  );
}

/** Every member is an `op` (`assertEveryMethodIsOp`); a system ctx is refused before any read. */
export function createPageActivityService(deps: PageActivityServiceDeps) {
  return { listPageActivity: listPageActivityOp(deps) };
}

export type PageActivityService = ReturnType<typeof createPageActivityService>;
