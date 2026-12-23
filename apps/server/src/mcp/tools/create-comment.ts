import {
  CreateCommentInput,
  CreateCommentOutput,
  ThreadId,
  UserId,
  type CommentBody,
  type CommentSpan,
} from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";

function buildCommentBody(text: string, mentionIds: readonly string[] | undefined): CommentBody {
  const spans: CommentSpan[] = [{ type: "text", text }];
  if (mentionIds !== undefined) {
    for (const rawId of mentionIds) {
      spans.push({ type: "mention", userId: UserId.parse(rawId) });
    }
  }
  return { v: 1, spans };
}

async function runCreateComment(env: ToolEnv, input: CreateCommentInput): Promise<CreateCommentOutput> {
  const { ctx, located } = await env.resolve(input.page_id);
  if (located.kind !== "page") throw new AppError("NOT_FOUND");
  const created = await env.services.createComment(ctx, {
    pageId: located.pageId,
    ...(input.block_id === undefined ? {} : { blockId: input.block_id }),
    ...(input.quote_text === undefined ? {} : { quoteText: input.quote_text }),
    ...(input.thread_id === undefined ? {} : { threadId: ThreadId.parse(input.thread_id) }),
    body: buildCommentBody(input.body, input.mention_user_ids),
  });
  return { thread_id: created.threadId, comment_id: created.commentId };
}

export const createCommentTool = defineToolDef({
  name: "create_comment",
  input: CreateCommentInput,
  output: CreateCommentOutput,
  write: true,
  run: runCreateComment,
});
