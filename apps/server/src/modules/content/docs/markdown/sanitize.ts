import {
  BLOCK_TYPES,
  DOC_LIMITS,
  DocBlock,
  checkDocLimits,
  isAllowedHref,
  isAllowedMediaUrl,
  InlineDateMention,
  PageId,
  type BlockTree,
} from "@tn/core/contracts";
import { AppError } from "../../../../errors.ts";

const ALLOWED_BLOCK_TYPES = new Set<string>(BLOCK_TYPES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function buildBoundedBlockTree(items: readonly unknown[]): BlockTree[] {
  const roots: BlockTree[] = [];
  const stack: Array<{ raw: readonly unknown[]; target: BlockTree[]; depth: number }> = [
    { raw: items, target: roots, depth: 1 },
  ];
  let count = 0;

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) break;
    for (const item of frame.raw) {
      count += 1;
      const childrenTarget: BlockTree[] = [];
      frame.target.push({ children: childrenTarget });
      if (count > DOC_LIMITS.maxBlocks || frame.depth > DOC_LIMITS.maxDepth) {
        return roots;
      }
      if (isRecord(item) && Array.isArray(item.children) && item.children.length > 0) {
        stack.push({ raw: item.children, target: childrenTarget, depth: frame.depth + 1 });
      }
    }
  }
  return roots;
}

function sanitizeStyles(raw: unknown): Record<string, unknown> {
  return isRecord(raw) ? raw : {};
}

function sanitizeTextItems(items: readonly unknown[]): Array<{ type: "text"; text: string; styles: Record<string, unknown> }> {
  const out: Array<{ type: "text"; text: string; styles: Record<string, unknown> }> = [];
  for (const item of items) {
    if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
      out.push({ type: "text", text: item.text, styles: sanitizeStyles(item.styles) });
    }
  }
  return out;
}

/** Kept only with a UUID `pageId`; any other prop is dropped. */
function sanitizePageMention(props: unknown): unknown[] {
  const pageId = PageId.safeParse(isRecord(props) ? props.pageId : undefined);
  return pageId.success ? [{ type: "pageMention", props: { pageId: pageId.data } }] : [];
}

/** Kept only with a real calendar day. */
function sanitizeDateMention(item: unknown): unknown[] {
  const parsed = InlineDateMention.safeParse(item);
  return parsed.success ? [parsed.data] : [];
}

function sanitizeLink(href: unknown, content: unknown): unknown[] {
  const inner = Array.isArray(content) ? sanitizeTextItems(content) : [];
  return typeof href === "string" && isAllowedHref(href) ? [{ type: "link", href, content: inner }] : inner;
}

function sanitizeInlineContent(items: unknown): unknown[] {
  if (!Array.isArray(items)) return [];
  const out: unknown[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item.type !== "string") continue;
    if (item.type === "text" && typeof item.text === "string") {
      out.push({ type: "text", text: item.text, styles: sanitizeStyles(item.styles) });
    } else if (item.type === "link") {
      out.push(...sanitizeLink(item.href, item.content));
    } else if (item.type === "mention") {
      out.push({ type: "mention", props: item.props });
    } else if (item.type === "pageMention") {
      out.push(...sanitizePageMention(item.props));
    } else if (item.type === "dateMention") {
      out.push(...sanitizeDateMention(item));
    }
  }
  return out;
}

function sanitizeTableContent(raw: unknown): unknown {
  if (!isRecord(raw) || raw.type !== "tableContent" || !Array.isArray(raw.rows)) return raw;
  const rows: Array<{ cells: unknown[][] }> = [];
  for (const row of raw.rows) {
    if (!isRecord(row) || !Array.isArray(row.cells)) continue;
    const cells: unknown[][] = row.cells.map((cell) => {
      if (Array.isArray(cell)) return sanitizeInlineContent(cell);
      if (isRecord(cell) && cell.type === "tableCell") return sanitizeInlineContent(cell.content);
      return [];
    });
    rows.push({ cells });
  }
  return { type: "tableContent", rows };
}

function sanitizeProps(type: string, rawProps: unknown): { ok: boolean; props?: Record<string, unknown> } {
  if (!isRecord(rawProps)) return { ok: true };
  if (type === "image" || type === "file") {
    const url = rawProps.url;
    if (typeof url !== "string" || (url !== "" && !isAllowedMediaUrl(url))) {
      return { ok: false };
    }
    const next: Record<string, unknown> = { ...rawProps };
    if (next.previewWidth === null) delete next.previewWidth;
    return { ok: true, props: next };
  }
  if (type === "heading" && typeof rawProps.level === "number") {
    const level = Math.min(3, Math.max(1, Math.trunc(rawProps.level)));
    return { ok: true, props: { ...rawProps, level } };
  }
  return { ok: true, props: rawProps };
}

function sanitizeContent(type: string, rawContent: unknown): unknown {
  if (type === "codeBlock") {
    return Array.isArray(rawContent) ? sanitizeTextItems(rawContent) : [];
  }
  if (type === "table") {
    return sanitizeTableContent(rawContent);
  }
  return sanitizeInlineContent(rawContent);
}

function sanitizeSingleBlock(raw: unknown): DocBlock | null {
  if (!isRecord(raw) || typeof raw.type !== "string" || !ALLOWED_BLOCK_TYPES.has(raw.type)) {
    return null;
  }
  const propsResult = sanitizeProps(raw.type, raw.props);
  if (!propsResult.ok) return null;

  const children = Array.isArray(raw.children) ? sanitizeBlockArray(raw.children) : [];
  const candidate: Record<string, unknown> = {
    id: raw.id,
    type: raw.type,
    children,
  };
  if (propsResult.props !== undefined) candidate.props = propsResult.props;
  if (raw.content !== undefined) candidate.content = sanitizeContent(raw.type, raw.content);

  const parsed = DocBlock.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function sanitizeBlockArray(items: readonly unknown[]): DocBlock[] {
  const out: DocBlock[] = [];
  for (const item of items) {
    const sanitized = sanitizeSingleBlock(item);
    if (sanitized !== null) out.push(sanitized);
  }
  return out;
}

export function sanitizeBlocks(blocks: unknown): DocBlock[] {
  if (!Array.isArray(blocks)) return [];
  const tree = buildBoundedBlockTree(blocks);
  const limitStatus = checkDocLimits(tree);
  if (limitStatus !== "ok") {
    throw new AppError("DOC_TOO_LARGE", `Document exceeds limits: ${limitStatus}`);
  }
  return sanitizeBlockArray(blocks);
}
