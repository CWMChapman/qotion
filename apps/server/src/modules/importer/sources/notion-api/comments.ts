// Notion's open comments to Qotion threads. Everything is written silently, authored by the
// importing user, and keyed by external refs so a re-run only appends what is new.
import {
  COMMENT_LIMITS,
  PageId,
  SafeUrl,
  parseCommentBody,
  type CommentBody,
  type CommentId,
  type ImportBlock,
  type NotionExport,
  type ThreadId,
} from "@tn/core/contracts";
import { z } from "zod";
import type { ServiceCtx } from "../../../../db/ctx.ts";
import { AppError } from "../../../../errors.ts";
import { FetchError } from "../../../../infra/fetch/port.ts";
import type { ExternalRef, ExternalRefsPort } from "../../../content/index.ts";
import type { NotionCommentSource } from "../../types.ts";
import { generationFor, metaFor, notionExternalId, putRef, sourceBlockId, withMutationId } from "../../upsert/refs.ts";
import type { ImportComments, RowOutcome } from "../../upsert/types.ts";
import { createNotionClient, type NotionClientDeps } from "./client.ts";

/** Block-level calls per import run (about 100 s at 3 requests a second). */
export const BLOCK_CALL_BUDGET = 300;
const CALL_SPACING_MS = 334;

const RawRichText = z.looseObject({
  plain_text: z.string(),
  href: z.string().nullable().optional(),
  annotations: z
    .looseObject({
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      code: z.boolean().optional(),
      strikethrough: z.boolean().optional(),
    })
    .optional(),
});

const RawComment = z.looseObject({
  id: z.string(),
  discussion_id: z.string(),
  created_time: z.string(),
  display_name: z.looseObject({ resolved_name: z.string().nullable().optional() }).optional(),
  rich_text: z.array(RawRichText),
});
type RawComment = z.infer<typeof RawComment>;

/** The Notion API as a comment source, paced to its 3 requests a second. */
export function createNotionCommentSource(deps: NotionClientDeps): NotionCommentSource {
  const client = createNotionClient(deps);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  return {
    async listComments(blockOrPageId) {
      await sleep(CALL_SPACING_MS);
      return client.listComments(blockOrPageId);
    },
  };
}

type TextSpan = Extract<CommentBody["spans"][number], { type: "text" }>;

function textSpan(item: z.infer<typeof RawRichText>): TextSpan {
  const marks = item.annotations;
  const href = SafeUrl.safeParse(item.href);
  return {
    type: "text",
    text: item.plain_text,
    ...(href.success ? { href: href.data } : {}),
    ...(marks?.bold === true ? { bold: true } : {}),
    ...(marks?.italic === true ? { italic: true } : {}),
    ...(marks?.code === true ? { code: true } : {}),
    ...(marks?.strikethrough === true ? { strike: true } : {}),
  };
}

/** Cuts to the comment body limits, marking a cut with an ellipsis. */
function withinLimits(spans: readonly TextSpan[]): TextSpan[] {
  const out: TextSpan[] = [];
  let room = COMMENT_LIMITS.maxChars - 1;
  for (const span of spans) {
    if (span.text.length === 0) continue;
    if (room === 0 || out.length === COMMENT_LIMITS.maxSpans - 1) return [...out, { type: "text", text: "…" }];
    if (span.text.length > room) return [...out, { ...span, text: `${span.text.slice(0, room)}…` }];
    out.push(span);
    room -= span.text.length;
  }
  return out;
}

/** "<Author> · <date>: <text>"; mentions arrive as plain "@Name" text, so nobody is mentioned. */
function bodyOf(comment: RawComment, prefix: string): CommentBody {
  const author = comment.display_name?.resolved_name ?? "Notion user";
  const attribution: TextSpan = { type: "text", text: `${author} · ${comment.created_time.slice(0, 10)}: `, bold: true };
  const lead: TextSpan[] = prefix === "" ? [attribution] : [{ type: "text", text: prefix }, attribution];
  return parseCommentBody({ v: 1, spans: withinLimits([...lead, ...comment.rich_text.map(textSpan)]) });
}

type Run = {
  deps: { comments: ImportComments; externalRefs: ExternalRefsPort };
  ctx: ServiceCtx;
  source: NotionCommentSource;
  refs: ReadonlyMap<string, ExternalRef>;
  blockCalls: number;
  blocksSkipped: number;
  /** Pages, blocks and single comments that could not be read. */
  unread: { pages: number; blocks: number; comments: number };
  imported: number;
};

/** Where a discussion goes: a row page, and the Notion block it hangs on (null = the page itself). */
type Target = { pageId: PageId; notionBlockId: string | null };

function commentCtx(ctx: ServiceCtx, externalId: string, generation: number): ServiceCtx {
  const suffix = generation === 0 ? "" : `:g${generation}`;
  return withMutationId(ctx, `notion-comment:${externalId}${suffix}`);
}

async function remember(run: Run, externalId: string, written: { commentId: CommentId; generation: number }): Promise<void> {
  const meta = metaFor({ generation: written.generation });
  await putRef(run.deps.externalRefs, run.ctx, { targetType: "comment", externalId, targetId: written.commentId, meta });
  run.imported += 1;
}

/**
 * Writes under the generation's mutation id. NOT_FOUND means an earlier run committed that id, died before
 * saving the ref, and the comment was deleted since: write it again under the next generation.
 */
async function writeComment<T>(
  run: Run,
  externalId: string,
  write: (ctx: ServiceCtx) => Promise<T>,
): Promise<{ value: T; generation: number }> {
  const generation = generationFor(run.refs.get(externalId) ?? null);
  const attempt = async (g: number) => ({ value: await write(commentCtx(run.ctx, externalId, g)), generation: g });
  return attempt(generation).catch((err: unknown) => {
    if (!(err instanceof AppError) || err.code !== "NOT_FOUND") throw err;
    return attempt(generation + 1);
  });
}

/** A block thread when the stored body has the block and takes it; otherwise a page thread that says so. */
async function createThread(run: Run, target: Target, first: RawComment): Promise<ThreadId> {
  const externalId = notionExternalId(first.id);
  const { pageId, notionBlockId } = target;
  const blockId = notionBlockId === null ? null : sourceBlockId(notionBlockId);
  const { value: thread, generation } = await writeComment(run, externalId, async (ctx) => {
    const create = async (anchorBlock: string | null) => {
      const prefix = notionBlockId !== null && anchorBlock === null ? "(on a block) " : "";
      const anchor = anchorBlock === null ? {} : { anchor: { v: 1 as const, kind: "block" as const, blockId: anchorBlock } };
      const input = { pageId, body: bodyOf(first, prefix), silent: true, ...anchor };
      return (await run.deps.comments.createThread(ctx, input)).thread;
    };
    return create(blockId).catch((err: unknown) => {
      // The block is not in the stored body, or the page is at its inline-thread cap: keep the discussion.
      const refused = err instanceof AppError && (err.code === "VALIDATION_FAILED" || err.code === "LIMIT_EXCEEDED");
      if (blockId === null || !refused) throw err;
      return create(null);
    });
  });
  const written = thread.comments[0];
  if (written === undefined) throw new AppError("INTERNAL", "import: a new thread has no comment");
  await remember(run, externalId, { commentId: written.id, generation });
  return thread.id;
}

/** A page's threads, listed at most once per row and only when a discussion already has refs. */
type Listing = () => ReturnType<ImportComments["listThreads"]>;

function listingOf(run: Run, pageId: PageId): Listing {
  let listed: ReturnType<Listing> | null = null;
  return () => (listed ??= run.deps.comments.listThreads(run.ctx, { pageId, includeResolved: true }));
}

/** The thread an earlier run made for this discussion, and the comments it holds. */
async function findThread(run: Run, listing: Listing, discussion: readonly RawComment[]) {
  const targets = new Set(discussion.flatMap((c) => run.refs.get(notionExternalId(c.id))?.targetId ?? []));
  if (targets.size === 0) return null;
  const { threads } = await listing();
  const thread = threads.find((t) => t.comments.some((c) => targets.has(c.id)));
  return thread === undefined ? null : { id: thread.id, commentIds: new Set<string>(thread.comments.map((c) => c.id)) };
}

async function importDiscussion(
  run: Run,
  target: Target & { listing: Listing },
  discussion: readonly RawComment[],
): Promise<void> {
  const [first, ...rest] = discussion;
  if (first === undefined) return;
  const existing = await findThread(run, target.listing, discussion);
  const threadId = existing?.id ?? (await createThread(run, target, first));
  for (const comment of existing === null ? rest : discussion) {
    const externalId = notionExternalId(comment.id);
    const ref = run.refs.get(externalId) ?? null;
    if (ref !== null && existing?.commentIds.has(ref.targetId) === true) continue;
    const input = { threadId, body: bodyOf(comment, ""), silent: true };
    const { value, generation } = await writeComment(run, externalId, (ctx) => run.deps.comments.reply(ctx, input));
    await remember(run, externalId, { commentId: value.comment.id, generation });
  }
}

const statusOf = (err: AppError): unknown => z.looseObject({ status: z.unknown() }).safeParse(err.details).data?.status;

const isForbidden = (err: unknown): boolean => err instanceof AppError && statusOf(err) === 403;

/** A failed read of one page or block; a 403 is not one, as it stops the whole run. */
const isUnreadable = (err: unknown): boolean =>
  err instanceof FetchError || (err instanceof AppError && err.code === "IMPORT_SOURCE_FAILED" && !isForbidden(err));

/** The readable comments of a page or block; null when the call itself failed. Reading is never fatal. */
async function readComments(run: Run, notionId: string): Promise<RawComment[] | null> {
  try {
    const raw = await run.source.listComments(notionId);
    return raw.flatMap((item) => {
      const parsed = RawComment.safeParse(item);
      if (parsed.success) return [parsed.data];
      run.unread.comments += 1;
      return [];
    });
  } catch (err) {
    if (!isUnreadable(err)) throw err;
    return null;
  }
}

/** One API call: the open comments of a page or block, grouped into discussions, oldest first. */
async function importFrom(run: Run, notionId: string, target: Target & { listing: Listing }): Promise<void> {
  const comments = await readComments(run, notionId);
  if (comments === null) {
    run.unread[target.notionBlockId === null ? "pages" : "blocks"] += 1;
    return;
  }
  comments.sort((a, b) => a.created_time.localeCompare(b.created_time));
  const discussions = new Map<string, RawComment[]>();
  for (const comment of comments) {
    const list = discussions.get(comment.discussion_id) ?? [];
    list.push(comment);
    discussions.set(comment.discussion_id, list);
  }
  for (const discussion of discussions.values()) await importDiscussion(run, target, discussion);
}

function textBlockIds(blocks: readonly ImportBlock[]): string[] {
  return blocks.flatMap((block) => [
    ...(block.notionBlockId !== undefined && (block.content?.length ?? 0) > 0 ? [block.notionBlockId] : []),
    ...textBlockIds(block.children ?? []),
  ]);
}

async function importRow(run: Run, row: { notionRowId: string; pageId: PageId; blocks: readonly ImportBlock[] }): Promise<void> {
  const { pageId } = row;
  const listing = listingOf(run, pageId);
  await importFrom(run, row.notionRowId, { pageId, listing, notionBlockId: null });
  for (const notionBlockId of textBlockIds(row.blocks)) {
    if (run.blockCalls >= BLOCK_CALL_BUDGET) {
      run.blocksSkipped += 1;
      continue;
    }
    run.blockCalls += 1;
    await importFrom(run, notionBlockId, { pageId, listing, notionBlockId });
  }
}

function warningsOf(run: Run): string[] {
  const warnings: string[] = [];
  if (run.blocksSkipped > 0) warnings.push(`block comments not imported for ${run.blocksSkipped} blocks`);
  const { pages, blocks, comments } = run.unread;
  if (pages + blocks + comments > 0) {
    warnings.push(`comments not imported for ${pages} pages/${blocks} blocks (${comments} unreadable comments skipped)`);
  }
  if (run.imported > 0) {
    warnings.push(`You are the author of ${run.imported} imported comments and will be notified of replies.`);
  }
  return warnings;
}

/** Imports the open comments of every live row page and its text blocks; returns the report's warnings. */
export async function importComments(o: {
  deps: Run["deps"];
  ctx: ServiceCtx;
  source: NotionCommentSource;
  export: NotionExport;
  outcomes: readonly RowOutcome[];
}): Promise<string[]> {
  const refs = await o.deps.externalRefs.findAll(o.ctx.workspaceId, "comment");
  const { deps, ctx, source } = o;
  const unread = { pages: 0, blocks: 0, comments: 0 };
  const run: Run = { deps, ctx, source, refs, unread, blockCalls: 0, blocksSkipped: 0, imported: 0 };
  try {
    for (const { state, rowId, notionRowId } of o.outcomes) {
      if (state === "trashed" || rowId === null) continue;
      await importRow(run, { notionRowId, pageId: PageId.parse(rowId), blocks: o.export.bodies[notionRowId] ?? [] });
    }
  } catch (err) {
    if (!isForbidden(err)) throw err;
    return [...warningsOf(run), 'comments not imported: the Notion integration lacks the "read comments" capability'];
  }
  return warningsOf(run);
}
