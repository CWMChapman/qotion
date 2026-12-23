// "Copy link" of one comment: always the full page of the thread's page, never a peek.
import type { CommentId, PageId, ThreadId } from "@tn/core/contracts";
import { copyLinkWithToast } from "../../common/clipboard/copyText.ts";
import { pagePath, withQuery } from "../../common/routing/index.ts";

export interface CommentLinkTarget {
  workspace: { n: string; slug: string };
  pageId: PageId;
  threadId: ThreadId;
  commentId: CommentId;
}

export function commentLinkUrl(origin: string, { workspace, pageId, threadId, commentId }: CommentLinkTarget): string {
  return `${origin}${withQuery(pagePath(workspace, pageId), { thread: threadId, comment: commentId })}`;
}

export async function copyCommentLink(target: CommentLinkTarget): Promise<void> {
  await copyLinkWithToast(commentLinkUrl(window.location.origin, target));
}
