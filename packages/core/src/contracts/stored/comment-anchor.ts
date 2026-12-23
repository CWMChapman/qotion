import { z } from "zod";
import { BlockAnchor } from "./comment-body.ts";

// Where a comment thread hangs, stored in `comment_threads.anchor`. Stored forever: never widen a v1 shape;
// a change is a new `v` plus a new fixture, and `parseThreadAnchor` upgrades older ones.

const EX_BLOCK = "f1a2b3c4-d5e6-47f8-9a0b-1c2d3e4f5a6b";
const EX_POS = { fmt: "y13", b64: "AAABBBCCC" } as const;
const EX_RANGE = { v: 1, kind: "range", start: EX_POS, end: EX_POS, blockId: EX_BLOCK, quote: "ship it on Friday" } as const;

export const YRelPos = z
  .object({ fmt: z.literal("y13"), b64: z.string().regex(/^[A-Za-z0-9_-]{4,256}$/) })
  .meta({
    id: "YRelPos",
    description: "A Yjs v13 relative position (`Y.encodeRelativePosition`), base64url encoded",
    examples: [EX_POS],
  });
export type YRelPos = z.infer<typeof YRelPos>;

export const ThreadAnchorPage = z
  .object({ v: z.literal(1), kind: z.literal("page") })
  .meta({ id: "ThreadAnchorPage", description: "A page-level discussion", examples: [{ v: 1, kind: "page" }] });

export const ThreadAnchorBlock = z
  .object({ v: z.literal(1), kind: z.literal("block"), blockId: BlockAnchor })
  .meta({ id: "ThreadAnchorBlock", description: "A thread on a whole block", examples: [{ v: 1, kind: "block", blockId: EX_BLOCK }] });

const rangeShape = {
  v: z.literal(1),
  kind: z.literal("range"),
  start: YRelPos.meta({ description: "Sticks to the first commented character (assoc 0)" }),
  end: YRelPos.meta({ description: "Sticks to the last commented character (assoc -1)" }),
  endBlockId: BlockAnchor.optional().meta({ description: "Set when the selection spans blocks" }),
  quote: z
    .string()
    .min(1)
    .max(500)
    // With the `u` flag this matches unpaired surrogates only, which Postgres jsonb rejects.
    .refine((quote) => !/\p{Surrogate}/u.test(quote), "quote must be well-formed Unicode")
    .meta({ description: "Text snapshot taken at creation, blocks joined by a newline" }),
  quoteTruncated: z.boolean().optional().meta({ description: "`quote` is the first and last 240 characters around an ellipsis" }),
};

export const ThreadAnchorRange = z
  .object({ ...rangeShape, blockId: BlockAnchor.meta({ description: "The block holding `start`" }) })
  .meta({ id: "ThreadAnchorRange", description: "A thread on a text selection, possibly across blocks", examples: [EX_RANGE] });

export const ThreadAnchor = z
  .discriminatedUnion("kind", [ThreadAnchorPage, ThreadAnchorBlock, ThreadAnchorRange])
  .meta({ id: "ThreadAnchor", description: "Thread anchor v1 as stored (strict)", examples: [EX_RANGE] });
export type ThreadAnchor = z.infer<typeof ThreadAnchor>;

const ThreadAnchorRangeInput = z
  .object({ ...rangeShape, blockId: BlockAnchor.optional().meta({ description: "Ignored: the server derives it" }) })
  .meta({
    id: "ThreadAnchorRangeRequest",
    description: "A text-selection anchor sent by a client; the server derives the blocks",
    examples: [EX_RANGE],
  });

/** What a client may send: as `ThreadAnchor`, but a range need not name its blocks. */
export const ThreadAnchorInput = z
  .discriminatedUnion("kind", [ThreadAnchorPage, ThreadAnchorBlock, ThreadAnchorRangeInput])
  .meta({ id: "ThreadAnchorRequest", description: "Thread anchor of a create request (strict)", examples: [EX_RANGE] });
export type ThreadAnchorInput = z.infer<typeof ThreadAnchorInput>;

export const ThreadAnchorUnknown = z
  .looseObject({ v: z.number().int(), kind: z.string() })
  .meta({
    id: "ThreadAnchorUnknown",
    description: "An anchor of a newer version or kind than the reader knows",
    examples: [{ v: 2, kind: "range" }],
  });
export type ThreadAnchorUnknown = z.infer<typeof ThreadAnchorUnknown>;

// OUTPUT ONLY (REST, MCP): tolerant, so an older client never fails a whole list on a newer anchor.
export const ThreadAnchorOut = z
  .union([ThreadAnchor, ThreadAnchorUnknown])
  .meta({ id: "ThreadAnchorOut", description: "Thread anchor as returned; readers tolerate unknown ones", examples: [EX_RANGE] });
export type ThreadAnchorOut = z.infer<typeof ThreadAnchorOut>;

/** Validates a stored anchor; a future v2 is upgraded here, v1 stays readable forever. */
export const parseThreadAnchor = (raw: unknown): ThreadAnchor => ThreadAnchor.parse(raw);
