import { z } from "zod";
import { Uuid } from "../ids.ts";
import { InlineContent, InlineText } from "./inline.ts";
import { isAllowedMediaUrl } from "./links.ts";

const BlockId = z.string().min(1).max(64);
const TextColors = { textColor: z.string().max(32).optional(), backgroundColor: z.string().max(32).optional() };
const TextProps = z.object({ ...TextColors, textAlignment: z.enum(["left", "center", "right", "justify"]).optional() });
const MediaUrl = z
  .string()
  .refine((url) => url === "" || isAllowedMediaUrl(url), { message: "Media URL must be /api/v1/files/<id> or https" });

const text = <T extends string>(type: T) => z.object({ id: BlockId, type: z.literal(type), props: TextProps.optional(), content: InlineContent });

// Why no `children` here: the recursive part is added once in DocBlock, so each block kind stays flat.
const BlockBody = z.discriminatedUnion("type", [
  text("paragraph"),
  text("quote"),
  text("bulletListItem"),
  text("numberedListItem"),
  text("toggleListItem"),
  z.object({
    id: BlockId,
    type: z.literal("heading"),
    props: TextProps.extend({ level: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
    content: InlineContent,
  }),
  z.object({
    id: BlockId,
    type: z.literal("checkListItem"),
    props: TextProps.extend({ checked: z.boolean() }),
    content: InlineContent,
  }),
  z.object({
    id: BlockId,
    type: z.literal("codeBlock"),
    props: z.object({ language: z.string().max(64) }),
    content: z.array(InlineText).max(2_000),
  }),
  z.object({ id: BlockId, type: z.literal("divider") }),
  z.object({
    id: BlockId,
    type: z.literal("callout"),
    // `icon` "" means no icon; absent means the default 💡. `backgroundColor` defaults to "gray".
    props: z.object({ ...TextColors, icon: z.string().max(16).optional() }).optional(),
    content: InlineContent,
  }),
  z.object({
    id: BlockId,
    type: z.literal("table"),
    content: z.object({
      type: z.literal("tableContent"),
      rows: z.array(z.object({ cells: z.array(InlineContent).max(100) })).max(1_000),
    }),
  }),
  z.object({
    id: BlockId,
    type: z.literal("image"),
    props: z.object({ url: MediaUrl, caption: z.string().max(2_000), previewWidth: z.number().int().positive().optional() }),
  }),
  z.object({ id: BlockId, type: z.literal("file"), props: z.object({ url: MediaUrl, name: z.string().max(255) }) }),
  z.object({
    id: BlockId,
    type: z.literal("databaseView"),
    props: z.object({ databaseId: Uuid, viewId: Uuid }),
  }),
]);

export type DocBlock = z.infer<typeof BlockBody> & { children: DocBlock[] };

// Recursion goes through z.lazy so the inferred type does not depend on itself; depth and size are bounded by
// checkDocLimits before blocks are validated one by one.
export const DocBlock: z.ZodType<DocBlock> = z.lazy(() =>
  z.intersection(BlockBody, z.object({ children: z.array(DocBlock).max(5_000) })),
).meta({
  id: "DocBlock",
  description: "A page body block (doc schema v1): BlockNote subset plus the file and databaseView blocks",
  examples: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "Hello", styles: {} }], children: [] }],
});
