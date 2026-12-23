import {
  GetCommentsInput,
  GetCommentsOutput,
  SafeUrl,
  type CommentBody,
  type CommentSpan,
} from "@tn/core/contracts";
import { AppError } from "../../errors.ts";
import { withNotice } from "../render.ts";
import { defineToolDef, type ToolEnv } from "../tool.ts";

function renderTextSpan(span: Extract<CommentSpan, { type: "text" }>): string {
  let out = span.code ? `\`${span.text}\`` : span.text;
  if (!span.code) {
    if (span.bold) out = `**${out}**`;
    if (span.italic) out = `*${out}*`;
    if (span.strike) out = `~~${out}~~`;
  }
  if (span.href !== undefined && SafeUrl.safeParse(span.href).success) {
    return `[${out}](${span.href})`;
  }
  return out;
}

function renderSpan(span: CommentSpan, mentionNames: Record<string, string>): string {
  if (span.type === "mention") {
    const name = mentionNames[span.userId];
    return name === undefined ? "@unknown" : `@${name}`;
  }
  return renderTextSpan(span);
}

export function renderCommentMarkdown(
  body: CommentBody | null,
  mentionNames: Record<string, string>,
): string | null {
  if (body === null) return null;
  return body.spans.map((span) => renderSpan(span, mentionNames)).join("");
}

async function runGetComments(env: ToolEnv, input: GetCommentsInput): Promise<GetCommentsOutput> {
  const { ctx, located } = await env.resolve(input.page_id);
  if (located.kind !== "page") throw new AppError("NOT_FOUND");
  const { threads, mentionNames } = await env.services.getComments(ctx, {
    pageId: located.pageId,
    includeResolved: input.include_resolved ?? false,
  });
  return withNotice({
    threads: threads.map((t) => ({
      id: t.id,
      block_id: t.blockId,
      anchor_kind: t.anchorKind,
      quote: t.quote,
      last_activity_at: t.lastActivityAt,
      resolved: t.resolved,
      comments: t.comments.map((c) => ({
        id: c.id,
        author_name: c.authorName,
        created_at: c.createdAt,
        deleted: c.deleted,
        text_markdown: c.deleted ? null : renderCommentMarkdown(c.body, mentionNames),
      })),
    })),
  });
}

export const getCommentsTool = defineToolDef({
  name: "get_comments",
  input: GetCommentsInput,
  output: GetCommentsOutput,
  write: false,
  run: runGetComments,
});
