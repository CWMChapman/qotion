import { z } from "zod";
import { ImportBlock, type ImportInline } from "@tn/core/contracts";
import type { NotionClient } from "./client.ts";

const MAX_DEPTH = 3;

const RawRichTextItem = z.looseObject({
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

const RawRichTextContainer = z.looseObject({
  rich_text: z.array(RawRichTextItem).optional(),
});

const RawToDoContainer = z.looseObject({
  rich_text: z.array(RawRichTextItem).optional(),
  checked: z.boolean().optional(),
});

const RawImageContainer = z.looseObject({
  type: z.enum(["file", "external"]),
  file: z.looseObject({ url: z.string() }).optional(),
  external: z.looseObject({ url: z.string() }).optional(),
  caption: z.array(RawRichTextItem).optional(),
});

const RawBlock = z.looseObject({
  id: z.string(),
  type: z.string(),
  has_children: z.boolean().optional(),
});
type RawBlock = z.infer<typeof RawBlock>;

function mapInline(raw: unknown): ImportInline[] {
  const parsed = RawRichTextContainer.safeParse(raw);
  const items = parsed.success ? parsed.data.rich_text ?? [] : [];
  return items.map((item) => {
    const ann = item.annotations;
    const textRun = {
      type: "text" as const,
      text: item.plain_text,
      ...(ann?.bold ? { bold: true } : {}),
      ...(ann?.italic ? { italic: true } : {}),
      ...(ann?.code ? { code: true } : {}),
      ...(ann?.strikethrough ? { strike: true } : {}),
    };
    if (item.href) return { type: "link", href: item.href, content: [textRun] };
    return textRun;
  });
}

function plainTextFromPayload(payload: unknown): string {
  const parsed = RawRichTextContainer.safeParse(payload);
  if (!parsed.success || !parsed.data.rich_text) return "";
  return parsed.data.rich_text.map((t) => t.plain_text).join("");
}

function mapImageBlock(block: RawBlock): ImportBlock {
  const img = RawImageContainer.safeParse(block["image"]);
  if (!img.success) return { type: "unsupported", notionType: block.type };
  const url = img.data.type === "file" ? img.data.file?.url : img.data.external?.url;
  if (!url) return { type: "unsupported", notionType: block.type };
  const caption = (img.data.caption ?? []).map((t) => t.plain_text).join("");
  return ImportBlock.parse({
    type: "image",
    image: {
      kind: img.data.type === "file" ? "notion-hosted" : "external",
      url,
      notionBlockId: block.id,
      ...(caption ? { caption } : {}),
    },
  });
}

function mapHeadingLevel(type: string): 1 | 2 | 3 {
  if (type === "heading_1") return 1;
  if (type === "heading_2") return 2;
  return 3;
}

function withChildren(base: ImportBlock, children: ImportBlock[]): ImportBlock {
  return children.length > 0 ? { ...base, children } : base;
}

const RawCallout = z.looseObject({
  icon: z.looseObject({ type: z.string(), emoji: z.string().optional() }).nullable().optional(),
  color: z.string().optional(),
});

/** Notion's `x_background` is our background colour `x`, a bare `x` the text colour; a non-emoji icon becomes 💡. */
function mapCallout(payload: unknown): ImportBlock {
  const parsed = RawCallout.safeParse(payload);
  const { icon, color = "default" } = parsed.success ? parsed.data : {};
  const emoji = icon?.type === "emoji" && icon.emoji !== undefined && icon.emoji.length <= 16 ? icon.emoji : "💡";
  const background = color.endsWith("_background");
  const name = background ? color.slice(0, -"_background".length) : color;
  return {
    type: "callout",
    icon: emoji,
    backgroundColor: background ? name : "default",
    textColor: background ? "default" : name,
    content: mapInline(payload),
  };
}

function mapToDo(payload: unknown, children: ImportBlock[]): ImportBlock {
  const todo = RawToDoContainer.safeParse(payload);
  return withChildren(
    { type: "checkListItem", checked: Boolean(todo.success && todo.data.checked), content: mapInline(payload) },
    children,
  );
}

function mapSingleBlock(raw: unknown, children: ImportBlock[]): ImportBlock {
  const block = RawBlock.parse(raw);
  const payload = block[block.type];
  switch (block.type) {
    case "paragraph":
      return withChildren({ type: "paragraph", content: mapInline(payload) }, children);
    case "heading_1":
    case "heading_2":
    case "heading_3":
      return withChildren({ type: "heading", level: mapHeadingLevel(block.type), content: mapInline(payload) }, children);
    case "bulleted_list_item":
      return withChildren({ type: "bulletListItem", content: mapInline(payload) }, children);
    case "numbered_list_item":
      return withChildren({ type: "numberedListItem", content: mapInline(payload) }, children);
    case "to_do":
      return mapToDo(payload, children);
    case "divider":
      return { type: "divider" };
    case "image":
      return mapImageBlock(block);
    case "callout":
      return withChildren(mapCallout(payload), children);
    default: {
      const text = plainTextFromPayload(payload);
      return {
        type: "unsupported",
        notionType: block.type,
        ...(text ? { content: [{ type: "text", text }] } : {}),
      };
    }
  }
}

/** Recursively loads and maps Notion blocks for a page/block up to depth 3. */
export async function loadPageBlocks(client: NotionClient, blockId: string, depth = 0): Promise<ImportBlock[]> {
  const rawBlocks = await client.getBlockChildren(blockId);
  const out: ImportBlock[] = [];
  for (const raw of rawBlocks) {
    const parsed = RawBlock.parse(raw);
    const children = parsed.has_children && depth < MAX_DEPTH
      ? await loadPageBlocks(client, parsed.id, depth + 1)
      : [];
    out.push(ImportBlock.parse({ ...mapSingleBlock(raw, children), notionBlockId: parsed.id }));
  }
  return out;
}
