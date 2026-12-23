import type { PageId } from "@tn/core/contracts";
import type { ServiceCtx } from "../db/ctx.ts";
import { AppError } from "../errors.ts";
import {
  findRemoteAttachments,
  findRemoteImages,
  rewriteRemoteAttachments,
  rewriteRemoteImages,
  type FoundAttachment,
} from "./markdown-images.ts";
import { sanitizeAgentMarkdown } from "./refs.ts";
import type { ToolEnv } from "./tool.ts";

// Images and attachments in agent Markdown that point at an https URL are downloaded and stored as the page's own
// files before the write (ADR 0011, 0014), so they become real blocks. A failed download keeps today's behaviour (a
// link) and is reported as a warning; it never fails the write.

/** At most this many distinct downloads (images and attachments together) per tool call; the rest stay links. */
export const MAX_IMAGES_PER_CALL = 20;
const FETCH_CONCURRENCY = 4;
const SHOWN_URL_MAX = 120;

/** What is left of one tool call's download allowance; shared by every page of a create_pages batch. */
export type ImageBudget = { left: number };
export const imageBudget = (): ImageBudget => ({ left: MAX_IMAGES_PER_CALL });

const escapeAlt = (alt: string): string => alt.replace(/[\\[\]]/g, "\\$&");

/** Host and path only: signed query strings are long and need not be echoed back. */
export function shownUrl(url: string): string {
  const parsed = URL.parse(url);
  const text = parsed === null ? url : `${parsed.host}${parsed.pathname}`;
  return text.length > SHOWN_URL_MAX ? `${text.slice(0, SHOWN_URL_MAX)}…` : text;
}

type Outcome = { stored: string } | { failed: string };

/**
 * One download. No access to the page fails the write anyway, and anything that is not an AppError (blob store or
 * database down) is a server fault: both are thrown, not turned into a warning. The files module already words a
 * failed fetch generically, so a warning never tells an internal host from a dead one.
 */
async function runGuarded(task: () => Promise<string>): Promise<Outcome> {
  try {
    return { stored: await task() };
  } catch (err) {
    if (!(err instanceof AppError) || err.code === "FORBIDDEN" || err.code === "NOT_FOUND") throw err;
    return { failed: err.message !== err.code ? err.message : "the download failed" };
  }
}

async function runPool<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  // Once one download throws, the write fails: the other workers finish what they hold but start nothing new.
  let stopped = false;
  const worker = async (): Promise<void> => {
    for (let item = queue.shift(); item !== undefined && !stopped; item = queue.shift()) {
      try {
        await task(item);
      } catch (err) {
        stopped = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(FETCH_CONCURRENCY, queue.length) }, worker));
}

async function storeImages(
  env: ToolEnv,
  ctx: ServiceCtx,
  target: { pageId: PageId; urls: readonly string[] },
): Promise<Map<string, Outcome>> {
  const out = new Map<string, Outcome>();
  const store = env.services.storeRemoteImage;
  if (store === undefined) {
    for (const url of target.urls) out.set(url, { failed: "this server does not download images" });
    return out;
  }
  await runPool(target.urls, async (url) => {
    out.set(url, await runGuarded(() => store(ctx, target.pageId, url)));
  });
  return out;
}

const attachmentKey = (a: { url: string; name: string }): string => `${a.url}\u0000${a.name}`;

async function storeAttachments(
  env: ToolEnv,
  ctx: ServiceCtx,
  target: { pageId: PageId; items: readonly FoundAttachment[] },
): Promise<Map<string, Outcome>> {
  const out = new Map<string, Outcome>();
  const store = env.services.storeRemoteFile;
  if (store === undefined) {
    for (const item of target.items) out.set(attachmentKey(item), { failed: "this server does not download attachments" });
    return out;
  }
  await runPool(target.items, async (item) => {
    const name = item.name === "" ? undefined : item.name;
    out.set(attachmentKey(item), await runGuarded(() => store(ctx, target.pageId, item.url, name)));
  });
  return out;
}

type ImportInput = { pageId: PageId; markdown: string; budget: ImageBudget };
type ImportResult = { markdown: string; warnings: string[] };

function imageWarnings(urls: readonly string[], outcomes: Map<string, Outcome>): string[] {
  return urls.flatMap((url) => {
    const outcome = outcomes.get(url) ?? { failed: `more than ${MAX_IMAGES_PER_CALL} images in one call` };
    return "failed" in outcome ? [`image ${shownUrl(url)} not imported (${outcome.failed}); kept as a link`] : [];
  });
}

function attachmentWarnings(items: readonly FoundAttachment[], outcomes: Map<string, Outcome>): string[] {
  return items.flatMap((item) => {
    const outcome = outcomes.get(attachmentKey(item)) ?? { failed: `more than ${MAX_IMAGES_PER_CALL} downloads in one call` };
    return "failed" in outcome ? [`attachment ${shownUrl(item.url)} not imported (${outcome.failed}); kept as a link`] : [];
  });
}

/** Downloads the Markdown's https images and attachments into page `pageId` and points them at the stored files. */
export async function importRemoteImages(env: ToolEnv, ctx: ServiceCtx, input: ImportInput): Promise<ImportResult> {
  const images = findRemoteImages(input.markdown);
  const attachments = findRemoteAttachments(input.markdown);
  if (images.length === 0 && attachments.length === 0) return { markdown: input.markdown, warnings: [] };

  const left = Math.max(0, input.budget.left);
  const takenImages = images.slice(0, left);
  const takenAttachments = attachments.slice(0, Math.max(0, left - takenImages.length));
  input.budget.left -= takenImages.length + takenAttachments.length;
  const [imageOutcomes, attachmentOutcomes] = await Promise.all([
    storeImages(env, ctx, { pageId: input.pageId, urls: takenImages }),
    storeAttachments(env, ctx, { pageId: input.pageId, items: takenAttachments }),
  ]);
  const warnings = [...imageWarnings(images, imageOutcomes), ...attachmentWarnings(attachments, attachmentOutcomes)];

  const withImages = rewriteRemoteImages(input.markdown, ({ kind, url, alt }) => {
    const outcome = imageOutcomes.get(url);
    if (outcome === undefined || !("stored" in outcome)) return undefined;
    return kind === "notion" ? `<image source="${outcome.stored}">${alt}</image>` : `![${escapeAlt(alt)}](${outcome.stored})`;
  });
  const markdown = rewriteRemoteAttachments(withImages, ({ kind, url, name }) => {
    const outcome = attachmentOutcomes.get(attachmentKey({ url, name }));
    if (outcome === undefined || !("stored" in outcome)) return undefined;
    return `<${kind} source="${outcome.stored}">${name.replace(/[<>]/g, "_")}</${kind}>`;
  });
  return { markdown, warnings };
}

export type AgentMarkdownWrite = ImportInput & { mode: "replace" | "append"; mutationId?: string };

/** The MCP write path for page content: files imported, the rest sanitized, then written. Returns the warnings. */
export async function writeAgentMarkdown(env: ToolEnv, ctx: ServiceCtx, input: AgentMarkdownWrite): Promise<string[]> {
  const { markdown, warnings } = await importRemoteImages(env, ctx, input);
  await env.services.writeMarkdown(ctx, input.pageId, sanitizeAgentMarkdown(markdown, env.appUrl), {
    mode: input.mode,
    ...(input.mutationId === undefined ? {} : { mutationId: input.mutationId }),
  });
  return warnings;
}
