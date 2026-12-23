// Everything about an anchor that must happen before a write transaction or lock (phase A):
// the replay check, the flushed-doc read and the verification of a new thread's anchor.
import { setTimeout as sleep } from "node:timers/promises";
import type { CreateThreadRequest, PageId, ThreadAnchor } from "@tn/core/contracts";
import * as Y from "yjs";
import { findByMutation } from "../../../db/activity.ts";
import { actorId, type ServiceCtx } from "../../../db/ctx.ts";
import { runInTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import { readDocText } from "../anchors/doc-text.ts";
import { verifyBlockAnchor, verifyRangeCreate, type AnchorRefusal } from "../anchors/verify.ts";
import type { CommentSupport } from "./op-support.ts";

/** How long a client's not-yet-arrived Y update is waited for before the one re-read. */
const SYNC_WAIT_MS = 500;

/** True when this mutation id already wrote: the caller skips phase A and lets `withWrite` replay it. */
export async function alreadyWritten(sup: CommentSupport, ctx: ServiceCtx): Promise<boolean> {
  const prior = await runInTx(sup.deps.write.pool, (tx) =>
    findByMutation(tx, ctx.workspaceId, actorId(ctx.actor), ctx.clientMutationId),
  );
  return prior !== null;
}

/** Runs `check` on the flushed body, and once more after a short wait while `unsynced` says it is behind. */
export async function checkOnFlushedDoc<R>(
  sup: CommentSupport,
  at: { ctx: ServiceCtx; pageId: PageId },
  spec: { check: (doc: Y.Doc | null) => R; unsynced: (result: R) => boolean },
): Promise<R> {
  const read = () => sup.deps.docs.readYDocFlushed(at.ctx, at.pageId);
  const first = spec.check(await read());
  if (!spec.unsynced(first)) return first;
  await sleep(SYNC_WAIT_MS);
  return spec.check(await read());
}

/** The anchor engine says INVALID_INPUT; on the wire that is VALIDATION_FAILED. */
export const errorCode = (code: AnchorRefusal["code"]) => (code === "INVALID_INPUT" ? "VALIDATION_FAILED" : code);

type RangeInput = Extract<NonNullable<CreateThreadRequest["anchor"]>, { kind: "range" }>;

async function verifiedRange(
  sup: CommentSupport,
  ctx: ServiceCtx,
  input: { pageId: PageId; anchor: RangeInput; blockId: string | undefined },
): Promise<ThreadAnchor> {
  const { start, end, quote, quoteTruncated } = input.anchor;
  const verdict = await checkOnFlushedDoc(sup, { ctx, pageId: input.pageId }, {
    check: (doc) =>
      verifyRangeCreate(doc ?? new Y.Doc(), { start, end, quote, quoteTruncated, expectedBlockId: input.blockId }),
    unsynced: (result) => !result.ok && result.code === "ANCHOR_NOT_SYNCED",
  });
  if (!verdict.ok) throw new AppError(errorCode(verdict.code));
  return verdict.anchor;
}

/** `lenient`: a legacy `{ blockId }` create on a page whose body has no blocks yet is accepted as before. */
async function assertBlockExists(
  sup: CommentSupport,
  ctx: ServiceCtx,
  input: { pageId: PageId; blockId: string; lenient: boolean },
): Promise<void> {
  const exists = await checkOnFlushedDoc(sup, { ctx, pageId: input.pageId }, {
    check: (doc) => {
      if (doc !== null && verifyBlockAnchor(doc, input.blockId)) return true;
      return input.lenient && (doc === null || readDocText(doc).blocks.length === 0);
    },
    unsynced: (found) => !found,
  });
  if (!exists) throw new AppError("VALIDATION_FAILED", "The block is not on this page");
}

/** The anchor to store for a new thread; throws when the request's anchor does not hold up. */
export async function deriveCreateAnchor(
  sup: CommentSupport,
  ctx: ServiceCtx,
  input: CreateThreadRequest,
): Promise<ThreadAnchor> {
  const { pageId, blockId, anchor } = input;
  if (anchor === undefined) {
    if (blockId === undefined) return { v: 1, kind: "page" };
    await assertBlockExists(sup, ctx, { pageId, blockId, lenient: true });
    return { v: 1, kind: "block", blockId };
  }
  if (anchor.kind === "range") return verifiedRange(sup, ctx, { pageId, anchor, blockId });
  const primary = anchor.kind === "block" ? anchor.blockId : undefined;
  if (blockId !== undefined && blockId !== primary) {
    throw new AppError("VALIDATION_FAILED", "blockId does not match the anchor");
  }
  if (anchor.kind === "block") await assertBlockExists(sup, ctx, { pageId, blockId: anchor.blockId, lenient: false });
  return anchor;
}
