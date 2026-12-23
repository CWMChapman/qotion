import type { DocBlock, ImportBlock, PageId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import { FetchError } from "../../infra/fetch/port.ts";
import { createMutationId, metaFor, putRef, withMutationId } from "./upsert/refs.ts";
import type { ImportServiceDeps } from "./upsert/types.ts";

// Only Notion's own file hosts are downloaded; everything else is linked or reported.
const NOTION_IMAGE_HOSTS: ReadonlySet<string> = new Set([
  "prod-files-secure.s3.us-west-2.amazonaws.com",
  "s3.us-west-2.amazonaws.com",
  "file.notion.so",
  "img.notionusercontent.com",
]);

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 30_000;
const MAX_NAME_LENGTH = 255;
const FALLBACK_MIME = "image/png";

export type ImageOutcome = "downloaded" | "linked" | "failed";

export type ResolvedImage = {
  block: DocBlock;
  outcome: ImageOutcome;
  warning: string | undefined;
};

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** True for the https Notion hosts the importer may download from. */
export function isNotionHostedImage(url: string): boolean {
  const parsed = parseUrl(url);
  return parsed !== null && parsed.protocol === "https:" && NOTION_IMAGE_HOSTS.has(parsed.hostname);
}

export function isExternalHttpsImage(url: string): boolean {
  const parsed = parseUrl(url);
  return parsed !== null && parsed.protocol === "https:";
}

/** A safe file name derived from the URL path; the ingest op caps it at 255 characters. */
export function imageFileName(url: string): string {
  const parsed = parseUrl(url);
  const last = parsed?.pathname.split("/").filter((part) => part.length > 0).at(-1) ?? "";
  const name = last.length > 0 ? last : "image";
  return name.slice(0, MAX_NAME_LENGTH);
}

function paragraphFallback(caption: string, newId: () => string): DocBlock {
  return {
    id: newId(),
    type: "paragraph",
    content: [{ type: "text", text: `[image unavailable: ${caption}]`, styles: {} }],
    children: [],
  };
}

function imageBlock(url: string, caption: string, newId: () => string): DocBlock {
  return { id: newId(), type: "image", props: { url, caption }, children: [] };
}

type ImageInput = {
  deps: ImportServiceDeps;
  ctx: ServiceCtx;
  rowPageId: PageId;
  block: ImportBlock;
  externalId: string;
};

type DownloadInput = {
  deps: ImportServiceDeps;
  ctx: ServiceCtx;
  url: string;
  originPageId: PageId;
  externalId: string;
  mutationId: string;
  /** The source's own file name; default: from the URL path. */
  name?: string;
};

/** Downloads one image, stores it as a file of `originPageId` and records its ref; throws FetchError or AppError. */
export async function downloadImageFile(o: DownloadInput) {
  const response = await o.deps.fetch.request({
    method: "GET",
    url: o.url,
    maxBytes: MAX_IMAGE_BYTES,
    timeoutMs: IMAGE_TIMEOUT_MS,
  });
  if (response.status < 200 || response.status >= 300) throw new FetchError("FETCH_FAILED", `image status ${response.status}`);
  const contentType = response.headers["content-type"] ?? FALLBACK_MIME;
  const ingested = await o.deps.files.ingest(withMutationId(o.ctx, o.mutationId), {
    originPageId: o.originPageId,
    name: o.name?.slice(0, MAX_NAME_LENGTH) || imageFileName(o.url),
    contentType,
    bytes: response.body,
  });
  await putRef(o.deps.externalRefs, o.ctx, {
    targetType: "file",
    externalId: o.externalId,
    targetId: ingested.fileId,
    meta: metaFor({}),
  });
  return ingested;
}

async function download(o: ImageInput, image: NonNullable<ImportBlock["image"]>): Promise<DocBlock> {
  const ingested = await downloadImageFile({
    deps: o.deps,
    ctx: o.ctx,
    url: image.url,
    originPageId: o.rowPageId,
    externalId: o.externalId,
    mutationId: createMutationId("file", o.externalId, 0),
  });
  return imageBlock(ingested.url, image.caption ?? "", o.deps.newId);
}

/** Resolves one `image` ImportBlock into a doc image block or a paragraph fallback. */
export async function resolveImageBlock(o: ImageInput): Promise<ResolvedImage> {
  const image = o.block.image;
  const caption = image?.caption ?? "";
  if (image === undefined) {
    return { block: paragraphFallback(caption, o.deps.newId), outcome: "failed", warning: "image block without image data" };
  }
  if (image.kind === "external") {
    if (isExternalHttpsImage(image.url)) return { block: imageBlock(image.url, caption, o.deps.newId), outcome: "linked", warning: undefined };
    return { block: paragraphFallback(caption, o.deps.newId), outcome: "failed", warning: `image ${o.externalId} is not an https URL` };
  }
  if (!isNotionHostedImage(image.url)) {
    return { block: paragraphFallback(caption, o.deps.newId), outcome: "failed", warning: `image ${o.externalId} is not on a Notion file host` };
  }
  try {
    return { block: await download(o, image), outcome: "downloaded", warning: undefined };
  } catch (err) {
    if (err instanceof FetchError || err instanceof AppError) {
      return { block: paragraphFallback(caption, o.deps.newId), outcome: "failed", warning: `image ${o.externalId} could not be downloaded` };
    }
    throw err;
  }
}
