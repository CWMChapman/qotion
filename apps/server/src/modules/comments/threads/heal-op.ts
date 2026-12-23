// The batch anchor heal: every item is bound to the call's page before anything about
// its thread is read out, verified on the flushed doc before the transaction, then written under its version.
import {
  parseStoredEvent,
  parseThreadAnchor,
  storedCommentAnchorsHealed,
  type HealAnchorItem,
  type HealAnchorResult,
  type HealAnchorsRequest,
  type HealAnchorsResponse,
  type TeamId,
  type Thread,
  type ThreadId,
} from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as Y from "yjs";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import { op } from "../../workspaces/index.ts";
import { verifyHeal, type AnchorRefusal, type AnchorVerdict } from "../anchors/verify.ts";
import { alreadyWritten, checkOnFlushedDoc, errorCode } from "./anchor-phase.ts";
import { teamIdFromFacts, userActor, type CommentSupport } from "./op-support.ts";
import { getThreadScoped, updateThreadAnchor } from "./repo.ts";

type RangeAnchor = Extract<AnchorVerdict, { ok: true }>["anchor"];
type Candidate = { item: HealAnchorItem; thread: Thread };
type Accepted = { item: HealAnchorItem; anchor: RangeAnchor };
type Db = { orm: NodePgDatabase };

const notFound = (threadId: ThreadId): HealAnchorResult => ({ threadId, status: "rejected", code: "NOT_FOUND" });

function rejected(threadId: ThreadId, refusal: AnchorRefusal): HealAnchorResult {
  const details = refusal.code === "ANCHOR_HEAL_REFUSED" ? { details: { reason: refusal.reason } } : {};
  return { threadId, status: "rejected", code: errorCode(refusal.code), ...details };
}

/** The thread only when it is on this page: anything else answers like a thread that does not exist. */
async function boundThread(
  db: Db,
  at: { ctx: ServiceCtx; pageId: HealAnchorsRequest["pageId"] },
  threadId: ThreadId,
): Promise<Thread | null> {
  const thread = await getThreadScoped(db, at.ctx.workspaceId, threadId);
  return thread !== null && thread.pageId === at.pageId ? thread : null;
}

async function currentResult(
  sup: CommentSupport,
  db: Db,
  at: { status: "healed" | "stale"; thread: Thread },
): Promise<HealAnchorResult> {
  return { threadId: at.thread.id, status: at.status, thread: await sup.hydrateThread(db, at.thread) };
}

function verify(doc: Y.Doc, { item, thread }: Candidate): AnchorVerdict {
  // The repo parses stored anchors strictly; this only narrows the tolerant output type.
  const stored = parseThreadAnchor(thread.anchor);
  return verifyHeal(doc, { stored, resolved: thread.resolvedAt !== null, start: item.start, end: item.end });
}

/** Phase A: results already decided, and the items to write. Flushes and decodes the doc once for all. */
async function examine(sup: CommentSupport, ctx: ServiceCtx, input: HealAnchorsRequest) {
  const results = new Map<ThreadId, HealAnchorResult>();
  const candidates: Candidate[] = [];
  for (const item of input.heals) {
    const thread = await boundThread(sup.deps.db, { ctx, pageId: input.pageId }, item.threadId);
    if (thread === null) results.set(item.threadId, notFound(item.threadId));
    else if (thread.version !== item.version) {
      results.set(item.threadId, await currentResult(sup, sup.deps.db, { status: "stale", thread }));
    } else candidates.push({ item, thread });
  }
  const accepted: Accepted[] = [];
  if (candidates.length === 0) return { results, accepted };
  const verdicts = await checkOnFlushedDoc(sup, { ctx, pageId: input.pageId }, {
    check: (doc) => candidates.map((c) => ({ item: c.item, verdict: verify(doc ?? new Y.Doc(), c) })),
    unsynced: (all) => all.some(({ verdict }) => !verdict.ok && verdict.code === "ANCHOR_NOT_SYNCED"),
  });
  for (const { item, verdict } of verdicts) {
    if (verdict.ok) accepted.push({ item, anchor: verdict.anchor });
    else results.set(item.threadId, rejected(item.threadId, verdict));
  }
  return { results, accepted };
}

/** Rolls the write back when every accepted item went stale: a call that heals nothing writes nothing. */
class NothingHealed extends Error {}

type Phase = { ctx: ServiceCtx; teamId: TeamId; input: HealAnchorsRequest; results: Map<ThreadId, HealAnchorResult> };

/** Phase B: each accepted item under its thread version, in id order so concurrent heals cannot deadlock. */
async function writeHeals(
  sup: CommentSupport,
  at: Phase & { tx: WriteTx; s: Scoped },
  accepted: readonly Accepted[],
): Promise<ThreadId[]> {
  const { ctx, tx, s, teamId, input, results } = at;
  await sup.assertPageLive(tx, ctx, input.pageId);
  const healed: ThreadId[] = [];
  for (const { item, anchor } of [...accepted].sort((a, b) => a.item.threadId.localeCompare(b.item.threadId))) {
    const updated = await updateThreadAnchor(s, { threadId: item.threadId, teamId, version: item.version, anchor });
    if (updated !== null) healed.push(item.threadId);
    const thread = updated ?? (await boundThread({ orm: tx.orm }, { ctx, pageId: input.pageId }, item.threadId));
    const status = updated === null ? "stale" : "healed";
    results.set(item.threadId, thread === null ? notFound(item.threadId) : await currentResult(sup, { orm: tx.orm }, { status, thread }));
  }
  return healed;
}

/**
 * A retried call: what the first one healed, and the current state of everything else. An unhealed item
 * whose version has not moved was refused the first time, so it stays refused rather than `stale`.
 */
async function replayResults(
  sup: CommentSupport,
  at: { ctx: ServiceCtx; db: Db; input: HealAnchorsRequest },
  healed: readonly ThreadId[],
): Promise<HealAnchorsResponse> {
  const { ctx, db, input } = at;
  const results: HealAnchorResult[] = [];
  for (const { threadId, version } of input.heals) {
    const thread = await boundThread(db, { ctx, pageId: input.pageId }, threadId);
    if (thread === null) results.push(notFound(threadId));
    else if (healed.includes(threadId)) results.push(await currentResult(sup, db, { status: "healed", thread }));
    else if (thread.version === version) {
      results.push(rejected(threadId, { ok: false, code: "ANCHOR_HEAL_REFUSED", reason: "not_broken" }));
    } else results.push(await currentResult(sup, db, { status: "stale", thread }));
  }
  return { results };
}

const inRequestOrder = (input: HealAnchorsRequest, results: ReadonlyMap<ThreadId, HealAnchorResult>): HealAnchorsResponse => ({
  results: input.heals.map((item) => results.get(item.threadId) ?? notFound(item.threadId)),
});

async function commitHeals(
  sup: CommentSupport,
  at: Phase,
  accepted: readonly Accepted[],
): Promise<HealAnchorsResponse> {
  const { ctx, teamId, input, results } = at;
  const intent = { verb: "thread.anchors_healed", targetType: "page", targetId: input.pageId };
  try {
    return await sup.writeComment(ctx, { teamId }, {
      intent,
      run: async (tx, s) => {
        const threadIds = await writeHeals(sup, { ...at, tx, s }, accepted);
        if (threadIds.length === 0) throw new NothingHealed();
        const event = storedCommentAnchorsHealed({ teamId, pageId: input.pageId, threadIds });
        return { result: inRequestOrder(input, results), activity: { ...intent, teamId, event } };
      },
      replay: async (tx, _s, prior) => {
        const event = parseStoredEvent(prior.event);
        if (event.event !== "comment.anchors_healed") throw new AppError("INTERNAL", "Unexpected replay event");
        return replayResults(sup, { ctx, db: { orm: tx.orm }, input }, event.threadIds);
      },
    });
  } catch (err) {
    if (err instanceof NothingHealed) return inRequestOrder(input, results);
    throw err;
  }
}

export function healAnchorsOp(sup: CommentSupport) {
  return op(
    "comment.create",
    (ctx, input: HealAnchorsRequest) => sup.pageFacts(ctx, input.pageId),
    async (ctx, input, facts): Promise<HealAnchorsResponse> => {
      userActor(ctx);
      const teamId = teamIdFromFacts(facts);
      if (await alreadyWritten(sup, ctx)) return commitHeals(sup, { ctx, teamId, input, results: new Map() }, []);
      const { results, accepted } = await examine(sup, ctx, input);
      if (accepted.length === 0) return inRequestOrder(input, results);
      return commitHeals(sup, { ctx, teamId, input, results }, accepted);
    },
  );
}
