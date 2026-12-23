import { FileId, type DocBlock, type InlineContent, type UserId } from "@tn/core/contracts";

const FILE_PATH_RE = /^\/api\/v1\/files\/([^/?#]+)$/;

export type MentionName = (userId: UserId) => string;

/** A `pageMention` adds no text: its title belongs to the other page and is not looked up. */
function inlineText(content: InlineContent, mention: MentionName): string {
  const parts: string[] = [];
  for (const item of content) {
    if (item.type === "text") parts.push(item.text);
    else if (item.type === "link") parts.push(item.content.map((t) => t.text).join(""));
    else if (item.type === "mention") parts.push(`@${mention(item.props.userId)}`);
    else if (item.type === "dateMention") parts.push(`@${item.props.date}`);
  }
  return parts.join("");
}

/** One block's own plain text (children not included). */
export function blockText(block: DocBlock, mention: MentionName): string {
  if (block.type === "codeBlock") return block.content.map((t) => t.text).join("");
  if (block.type === "table") {
    return block.content.rows
      .map((row) => row.cells.map((cell) => inlineText(cell, mention)).filter(Boolean).join(" "))
      .filter(Boolean)
      .join("\n");
  }
  if (block.type === "image") return block.props.caption;
  if (block.type === "file") return block.props.name;
  if (block.type === "divider" || block.type === "databaseView") return "";
  return inlineText(block.content, mention);
}

/** The uploaded file a block URL points at, or null for an external or empty URL. */
export function fileIdFromUrl(url: string): FileId | null {
  const match = FILE_PATH_RE.exec(url);
  if (match?.[1] === undefined) return null;
  const parsed = FileId.safeParse(match[1]);
  return parsed.success ? parsed.data : null;
}
