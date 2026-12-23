import {
  CommentId,
  ThreadId,
  parseActivityDiff,
  parseStoredEvent,
  storedCommentCreated,
  type CreateThreadRequest,
  type TeamId,
  type ThreadAnchor,
  type ThreadResponse,
  type UserId,
  type CommentBody,
} from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import type { WriteTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import { op } from "../../workspaces/index.ts";
import { alreadyWritten, deriveCreateAnchor } from "./anchor-phase.ts";
import { teamIdFromFacts, userActor, type CommentSupport } from "./op-support.ts";
import { createThreadWithComment, getThreadScoped, lockAndCountInlineThreads } from "./repo.ts";

/** Open block and range threads a page may hold. */
export const INLINE_THREADS_MAX = 500;

/** `silent` is internal (the importer): the activity row is marked imported, so it notifies nobody. */
export type CreateThreadInput = CreateThreadRequest & { silent?: boolean };

export const importedDiff = (silent: boolean | undefined) =>
  silent === true ? { diff: parseActivityDiff("comment.created", { v: 1, imported: true }) } : {};

type Draft = { teamId: TeamId; anchor: ThreadAnchor; body: CommentBody; readerIds: UserId[] };

async function insertThread(
  sup: CommentSupport,
  at: { ctx: ServiceCtx; tx: WriteTx; s: Scoped },
  input: CreateThreadInput & Draft,
) {
  const { ctx, tx, s } = at;
  const { pageId, teamId, anchor } = input;
  const actor = userActor(ctx);
  // Phase B: row facts only, on this transaction's own connection.
  await sup.assertPageLive(tx, ctx, pageId);
  if (anchor.kind !== "page" && (await lockAndCountInlineThreads(s, pageId)) >= INLINE_THREADS_MAX) {
    throw new AppError("LIMIT_EXCEEDED", "This page has too many open comments");
  }
  const threadId = ThreadId.parse(sup.deps.newId());
  const commentId = CommentId.parse(sup.deps.newId());
  const thread = await createThreadWithComment(s, {
    threadId,
    commentId,
    pageId,
    teamId,
    blockId: null,
    anchor,
    authorId: actor.userId,
    actorKind: actor.kind,
    actorClientId: actor.kind === "agent" ? actor.clientId : null,
    body: input.body,
    at: ctx.now,
  });
  await sup.insertAndEmitMentions(tx, ctx, { pageId, commentId, userIds: input.readerIds });
  const event = storedCommentCreated({ teamId, pageId, threadId, commentId, blockId: thread.blockId, anchorKind: anchor.kind });
  const hydrated = await sup.hydrateThread({ orm: tx.orm }, thread);
  const activity = { verb: "comment.created", targetType: "comment", targetId: commentId, teamId, event, ...importedDiff(input.silent) };
  return { result: { thread: hydrated }, activity };
}

export function createThreadOp(sup: CommentSupport) {
  return op(
    "comment.create",
    (ctx, input: CreateThreadInput) => sup.pageFacts(ctx, input.pageId),
    async (ctx, input, facts): Promise<ThreadResponse> => {
      userActor(ctx);
      const teamId = teamIdFromFacts(facts);
      const { body, readerIds } = await sup.sanitizeMentions(ctx, teamId, input.body);
      const anchor = (await alreadyWritten(sup, ctx)) ? null : await deriveCreateAnchor(sup, ctx, input);
      return sup.writeComment(ctx, { teamId }, {
        intent: { verb: "comment.created", targetType: "comment" },
        run: (tx, s) => {
          if (anchor === null) throw new AppError("INTERNAL", "The earlier write of this mutation is gone");
          return insertThread(sup, { ctx, tx, s }, { ...input, teamId, anchor, body, readerIds });
        },
        replay: async (tx, s, prior) => {
          const ev = parseStoredEvent(prior.event);
          if (ev.event !== "comment.created") throw new AppError("INTERNAL", "Unexpected replay event");
          const thread = await getThreadScoped({ orm: tx.orm }, s.workspaceId, ev.threadId);
          if (thread === null) throw new AppError("NOT_FOUND");
          return { thread: await sup.hydrateThread({ orm: tx.orm }, thread) };
        },
      });
    },
  );
}
