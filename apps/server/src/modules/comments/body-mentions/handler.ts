import { MentionId, type PageId, type TeamId, type UserId, type WorkspaceId } from "@tn/core/contracts";
import { can } from "@tn/core/domain";
import type { WriteTx } from "../../../db/tx.ts";
import { createPagesPort, type BodyDerivedHandler } from "../../content/index.ts";
import { createWorkspaceAccess, type WorkspaceAccess } from "../../workspaces/index.ts";
import type { MentionHooks } from "../mentions/hooks.ts";
import { deleteMentions, insertMentions, listBodyMentions, revive, tombstone, type BodyMentionRow } from "../mentions/repo.ts";
import { TOMBSTONE_TTL_MS } from "../threads/purge-orphans.ts";
import { extractBodyMentions, type BodyMention } from "./extract.ts";

const RECENT_EDITOR_WINDOW_MS = 10 * 60_000;

export type RecentEditorsFn = (
  db: Pick<WriteTx, "orm">,
  opts: { workspaceId: WorkspaceId; pageId: PageId; since: Date },
) => Promise<{ userId: UserId; lastAt: Date }[]>;

export type BodyMentionsHandlerDeps = {
  recentEditors: RecentEditorsFn;
  mentionHooks: Pick<MentionHooks, "emit">;
  now: () => Date;
  newId: () => string;
};

type DesiredMention = BodyMention & { sourceKey: string };

const pairKey = (sourceKey: string, userId: UserId): string => `${sourceKey}\0${userId}`;

type LivePage = { teamId: TeamId };

/** The page's facts when it exists, belongs to the workspace and is not trashed; else null (nothing to sync). */
async function loadLivePage(
  tx: WriteTx,
  opts: { workspaceId: WorkspaceId; pageId: PageId },
): Promise<LivePage | null> {
  const page = await createPagesPort({ orm: tx.orm }).getFacts(opts.pageId);
  if (page === null || page.workspaceId !== opts.workspaceId || page.trashedAt !== null) return null;
  return { teamId: page.teamId };
}

async function filterReadableMentions(
  tx: WriteTx,
  opts: { workspaceId: WorkspaceId; page: LivePage; extracted: readonly BodyMention[] },
): Promise<Map<string, DesiredMention>> {
  const desired = new Map<string, DesiredMention>();
  const { page } = opts;
  const workspaces = createWorkspaceAccess({ orm: tx.orm });
  const readerCache = new Map<UserId, boolean>();
  for (const item of opts.extracted) {
    let readable = readerCache.get(item.userId);
    if (readable === undefined) {
      readable = await canReadPage(workspaces, {
        userId: item.userId,
        workspaceId: opts.workspaceId,
        teamId: page.teamId,
      });
      readerCache.set(item.userId, readable);
    }
    if (!readable) continue;
    const sourceKey = `body:${item.blockId}`;
    desired.set(pairKey(sourceKey, item.userId), { ...item, sourceKey });
  }
  return desired;
}

async function canReadPage(
  workspaces: Pick<WorkspaceAccess, "accessFacts">,
  opts: { userId: UserId; workspaceId: WorkspaceId; teamId: TeamId },
): Promise<boolean> {
  const facts = await workspaces.accessFacts({ userId: opts.userId, workspaceId: opts.workspaceId }, opts.teamId);
  return facts.membership !== null && facts.team !== undefined && can({ kind: "user", userId: opts.userId }, "page.read", facts);
}

function diffBodyMentions(
  desired: ReadonlyMap<string, DesiredMention>,
  existing: readonly BodyMentionRow[],
  now: Date,
): { toInsert: DesiredMention[]; toRevive: MentionId[]; toTombstone: MentionId[]; toReplace: MentionId[] } {
  const existingByKey = new Map<string, BodyMentionRow>();
  for (const row of existing) {
    existingByKey.set(pairKey(row.sourceKey, row.userId), row);
  }

  const toInsert: DesiredMention[] = [];
  const toRevive: MentionId[] = [];
  const toReplace: MentionId[] = [];
  for (const [key, item] of desired) {
    const row = existingByKey.get(key);
    if (row === undefined) {
      toInsert.push(item);
    } else if (row.removedAt !== null) {
      // Re-added within the cooldown is silent; after it, the mention counts as new.
      if (now.getTime() - row.removedAt.getTime() >= TOMBSTONE_TTL_MS) {
        toReplace.push(row.id);
        toInsert.push(item);
      } else {
        toRevive.push(row.id);
      }
    }
  }

  const toTombstone: MentionId[] = [];
  for (const row of existing) {
    if (row.removedAt === null && !desired.has(pairKey(row.sourceKey, row.userId))) {
      toTombstone.push(row.id);
    }
  }
  return { toInsert, toRevive, toTombstone, toReplace };
}

type Editor = { userId: UserId };

/** The page's recent editors, newest first. */
async function loadRecentEditors(
  deps: BodyMentionsHandlerDeps,
  tx: WriteTx,
  opts: { workspaceId: WorkspaceId; pageId: PageId; now: Date },
): Promise<Editor[]> {
  const since = new Date(opts.now.getTime() - RECENT_EDITOR_WINDOW_MS);
  return deps.recentEditors(tx, { workspaceId: opts.workspaceId, pageId: opts.pageId, since });
}

/**
 * Heuristic: the newest editor who is not the mentioned user. When the mentioned user is the only recent editor
 * it is a self-mention, which keeps them as author so that fanout does not notify them.
 */
function pickAuthor(editors: readonly Editor[], mentionedId: UserId): UserId | null {
  return (editors.find((e) => e.userId !== mentionedId) ?? editors[0])?.userId ?? null;
}

/**
 * Syncs body `@mention` rows on `onBodyDerived` by set diff, tombstoning removals for 24 h.
 * Every read goes through `tx`: asking the pool for a second connection while the derive transaction holds
 * one deadlocks once all connections are held by callers doing the same.
 */
export function createBodyMentionsHandler(deps: BodyMentionsHandlerDeps): BodyDerivedHandler {
  return async (tx, { workspaceId, pageId, blocks, changedBlockIds }) => {
    const page = await loadLivePage(tx, { workspaceId, pageId });
    if (page === null) return;

    const extracted = extractBodyMentions(blocks);
    const desired = await filterReadableMentions(tx, { workspaceId, page, extracted });
    const existing = await listBodyMentions(tx, { workspaceId, pageId });
    const now = deps.now();
    const { toInsert, toRevive, toTombstone, toReplace } = diffBodyMentions(desired, existing, now);

    await tombstone(tx, toTombstone, now);
    await revive(tx, toRevive);
    await deleteMentions(tx, toReplace);

    if (toInsert.length === 0) return;
    // Only a mention whose block was written in this save is attributed to the editor; one that merely
    // became visible (the mentioned user gained access) has no known author.
    const isChanged = (blockId: string): boolean => changedBlockIds === undefined || changedBlockIds.has(blockId);
    const editors = toInsert.some((item) => isChanged(item.blockId))
      ? await loadRecentEditors(deps, tx, { workspaceId, pageId, now })
      : [];
    const mentionIds = await insertMentions(
      tx,
      toInsert.map((item) => ({
        id: MentionId.parse(deps.newId()),
        workspaceId,
        pageId,
        userId: item.userId,
        createdBy: isChanged(item.blockId) ? pickAuthor(editors, item.userId) : null,
        sourceKey: item.sourceKey,
        commentId: null,
        createdAt: now,
      })),
    );
    await deps.mentionHooks.emit(tx, { workspaceId, mentionIds });
  };
}
