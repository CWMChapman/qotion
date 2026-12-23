import { z } from "zod";
import { UserId } from "../ids.ts";
import { SafeUrl } from "./url.ts";

export const COMMENT_LIMITS = { maxChars: 4_000, maxMentions: 20, maxSpans: 200 } as const;

/** A BlockNote block id a thread hangs on. Stored forever: never widen the pattern. */
export const BlockAnchor = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/)
  .meta({
    id: "BlockAnchor",
    description: "BlockNote block id a comment thread is anchored to (letters, digits, `_` and `-`, 1 to 64 characters)",
    examples: ["f1a2b3c4-d5e6-47f8-9a0b-1c2d3e4f5a6b"],
  });
export type BlockAnchor = z.infer<typeof BlockAnchor>;

// `href` reuses the doc link rule (SafeUrl): there is no second allowlist for comments.
const CommentTextSpan = z
  .object({
    type: z.literal("text"),
    text: z.string().min(1).max(COMMENT_LIMITS.maxChars),
    href: SafeUrl.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    code: z.boolean().optional(),
    strike: z.boolean().optional(),
  })
  .meta({ id: "CommentTextSpan", description: "A run of comment text with optional marks and a safe link" });

const CommentMentionSpan = z
  .object({ type: z.literal("mention"), userId: UserId })
  .meta({ id: "CommentMentionSpan", description: "An @mention of a workspace member; names are resolved at read time" });

export const CommentSpan = z
  .discriminatedUnion("type", [CommentTextSpan, CommentMentionSpan])
  .meta({
    id: "CommentSpan",
    description: "One inline run of a comment: text or a mention",
    examples: [{ type: "text", text: "Looks good", bold: true }],
  });
export type CommentSpan = z.infer<typeof CommentSpan>;

function withinLimits(body: { spans: CommentSpan[] }): boolean {
  let chars = 0;
  let mentions = 0;
  for (const span of body.spans) {
    if (span.type === "text") chars += span.text.length;
    else mentions += 1;
  }
  return chars <= COMMENT_LIMITS.maxChars && mentions <= COMMENT_LIMITS.maxMentions;
}

export const CommentBody = z
  .object({ v: z.literal(1), spans: z.array(CommentSpan).min(1).max(COMMENT_LIMITS.maxSpans) })
  .refine(withinLimits, { message: "A comment holds at most 4,000 characters of text and 20 mentions" })
  .meta({
    id: "CommentBody",
    description: "Comment body v1: 1 to 200 spans, at most 4,000 characters of text and 20 mentions in total",
    examples: [
      {
        v: 1,
        spans: [
          { type: "text", text: "Thanks " },
          { type: "mention", userId: "01950000-0000-7000-8000-000000000001" },
          { type: "text", text: ", see the doc", href: "https://example.com/doc" },
        ],
      },
    ],
  });
export type CommentBody = z.infer<typeof CommentBody>;

/** Validates a stored or incoming comment body; throws when it does not parse. */
export const parseCommentBody = (raw: unknown): CommentBody => CommentBody.parse(raw);
