import { quoteForDisplay } from "@tn/core/domain";
import type {
  BlockAnchor,
  CommentBody,
  CommentId,
  CommentResponse,
  CreateReplyRequest,
  CreateThreadRequest,
  ListThreadsQuery,
  PageId,
  ThreadId,
  ThreadResponse,
  ThreadsResponse,
  UserId,
} from "@tn/core/contracts";
import type { ServiceCtx } from "../db/ctx.ts";
import { AppError } from "../errors.ts";
import { blockQuotes, findQuoteAnchor } from "../modules/comments/index.ts";
import type { FlushedDocReader } from "../modules/content/index.ts";

export interface CommentsMcpDeps {
  newId: () => string;
  directory: { names(ctx: ServiceCtx, input: undefined): Promise<{ userId: UserId; name: string }[]> };
  docs?: Pick<FlushedDocReader, "readYDocFlushed">;
  comments?: {
    listThreads(ctx: ServiceCtx, input: ListThreadsQuery): Promise<ThreadsResponse>;
    /** Readable, else NOT_FOUND; then live, else PAGE_TRASHED. */
    assertCanComment(ctx: ServiceCtx, input: { pageId: PageId }): Promise<void>;
    createThread(ctx: ServiceCtx, input: CreateThreadRequest): Promise<ThreadResponse>;
    reply(ctx: ServiceCtx, input: CreateReplyRequest & { threadId: ThreadId; expectedPageId?: PageId }): Promise<CommentResponse>;
  };
}

const nextWriteCtx = (ctx: ServiceCtx, newId: () => string): ServiceCtx => ({ ...ctx, clientMutationId: newId() });

function requireComments(deps: CommentsMcpDeps) {
  if (deps.comments === undefined) throw new AppError("INTERNAL", "Comments service not configured");
  return deps.comments;
}

function collectMentionNames(
  threads: ThreadsResponse["threads"],
  nameMap: ReadonlyMap<UserId, string>,
): Record<string, string> {
  const mentionNames: Record<string, string> = {};
  const spans = threads.flatMap((t) => t.comments).flatMap((c) => c.body?.spans ?? []);
  for (const span of spans) {
    if (span.type !== "mention") continue;
    const name = nameMap.get(span.userId);
    if (name !== undefined) mentionNames[span.userId] = name;
  }
  return mentionNames;
}

function requireDocs(deps: CommentsMcpDeps) {
  if (deps.docs === undefined) throw new AppError("INTERNAL", "Page body reader not configured");
  return deps.docs;
}

type Threads = ThreadsResponse["threads"];

/** An anchor kind this build does not know is shown as a block thread on its primary block. */
const quotesBlock = (thread: Threads[number]) => thread.anchor.kind !== "range" && thread.blockId !== null;

/** Range quotes are the stored ones; block quotes are read from the live body, once per call. */
async function threadQuotes(deps: CommentsMcpDeps, ctx: ServiceCtx, input: { pageId: PageId; threads: Threads }) {
  const doc = input.threads.some(quotesBlock) ? await requireDocs(deps).readYDocFlushed(ctx, input.pageId) : null;
  const ofBlock = doc === null ? null : blockQuotes(doc);
  return (thread: Threads[number]): string | null => {
    const { anchor, blockId } = thread;
    if (anchor.kind === "range" && "quote" in anchor && typeof anchor.quote === "string") return quoteForDisplay(anchor.quote);
    return blockId === null ? null : (ofBlock?.(blockId) ?? null);
  };
}

/** Reads comment threads for a page and resolves author and mention display names. */
export async function readPageComments(
  deps: CommentsMcpDeps,
  ctx: ServiceCtx,
  input: { pageId: PageId; includeResolved: boolean },
) {
  const comments = requireComments(deps);
  const [{ threads }, members] = await Promise.all([
    comments.listThreads(ctx, { pageId: input.pageId, includeResolved: input.includeResolved }),
    deps.directory.names(ctx, undefined),
  ]);
  const nameMap = new Map(members.map((m) => [m.userId, m.name]));
  // After `listThreads`, which is the permission check.
  const quoteOf = await threadQuotes(deps, ctx, { pageId: input.pageId, threads });
  return {
    threads: threads.map((t) => ({
      id: t.id,
      blockId: t.blockId,
      anchorKind: t.anchor.kind,
      quote: quoteOf(t),
      lastActivityAt: t.lastActivityAt,
      resolved: t.resolvedAt !== null,
      comments: t.comments.map((c) => ({
        id: c.id,
        authorName: nameMap.get(c.author.id) ?? "@unknown",
        createdAt: c.createdAt,
        deleted: c.deletedAt !== null,
        body: c.body,
      })),
    })),
    mentionNames: collectMentionNames(threads, nameMap),
  };
}

/** The range anchor around the one occurrence of `quoteText` in the live body. */
async function rangeAnchorFor(
  deps: CommentsMcpDeps,
  ctx: ServiceCtx,
  input: { pageId: PageId; quoteText: string; blockId?: BlockAnchor },
) {
  // Before the flush: whether a text exists must not leak from a page the caller cannot read.
  await requireComments(deps).assertCanComment(ctx, { pageId: input.pageId });
  const doc = await requireDocs(deps).readYDocFlushed(ctx, input.pageId);
  const found = doc === null ? null : findQuoteAnchor(doc, { quote: input.quoteText, blockId: input.blockId });
  if (found?.ok) return found.anchor;
  throw new AppError(
    "VALIDATION_FAILED",
    found?.reason === "ambiguous"
      ? "quote_text is ambiguous; add block_id or quote more of the surrounding text"
      : "quote_text not found; it must be exact text inside one block (check block_id)",
  );
}

/** Creates a new comment thread or replies to an existing thread on a page. */
export async function createPageComment(
  deps: CommentsMcpDeps,
  ctx: ServiceCtx,
  input: { pageId: PageId; blockId?: BlockAnchor; quoteText?: string; threadId?: ThreadId; body: CommentBody },
): Promise<{ threadId: ThreadId; commentId: CommentId }> {
  const comments = requireComments(deps);
  const writeCtx = nextWriteCtx(ctx, deps.newId);
  if (input.threadId !== undefined) {
    const { comment } = await comments.reply(writeCtx, {
      threadId: input.threadId,
      expectedPageId: input.pageId,
      body: input.body,
    });
    return { threadId: comment.threadId, commentId: comment.id };
  }
  const { pageId, blockId, quoteText } = input;
  // With a quote, `blockId` only limits the search: the server derives the blocks from the positions.
  const target =
    quoteText === undefined
      ? blockId === undefined ? {} : { blockId }
      : { anchor: await rangeAnchorFor(deps, ctx, { pageId, quoteText, ...(blockId === undefined ? {} : { blockId }) }) };
  const { thread } = await comments.createThread(writeCtx, {
    pageId,
    ...target,
    body: input.body,
  });
  const first = thread.comments[0];
  if (first === undefined) throw new AppError("INTERNAL", "Created thread has no comment");
  return { threadId: thread.id, commentId: first.id };
}
