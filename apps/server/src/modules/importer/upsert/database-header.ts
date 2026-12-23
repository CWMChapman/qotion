import { PageId, type NotionExport, type PageCover } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";
import { FetchError } from "../../../infra/fetch/port.ts";
import { downloadImageFile } from "../images.ts";
import { sourceStep, type CoverResult, type CoverStep } from "./covers.ts";
import { notionExternalId, updateMutationId, withMutationId } from "./refs.ts";
import type { ImportServiceDeps, RefBook } from "./types.ts";

// The database page's own icon and header cover. Like row covers: set on create and on a refresh, and one
// removed in Notion is kept.

type HeaderInput = {
  deps: ImportServiceDeps;
  ctx: ServiceCtx;
  export: NotionExport;
  /** Null while a dry run has not created the collection. */
  pageId: PageId | null;
  created: boolean;
  refBook: RefBook;
  refresh: boolean;
};

type HeaderPlan = { icon: string | undefined; step: CoverStep | null };

async function headerPlan(o: HeaderInput): Promise<HeaderPlan | null> {
  const { icon, cover, id } = o.export.database;
  if ((icon === undefined && cover === undefined) || !(o.created || o.refresh)) return null;
  const page = o.created || o.pageId === null ? null : (await o.deps.content.pages.get(o.ctx, { pageId: o.pageId })).page;
  const subject = { externalId: notionExternalId(id), rowId: o.pageId, what: "database" as const };
  const step = cover === undefined ? null : sourceStep(cover, subject, { refBook: o.refBook, current: page?.cover ?? undefined });
  return { icon: icon === page?.icon ? undefined : icon, step };
}

const result = (): CoverResult => ({ files: { downloaded: 0, linked: 0, failed: 0 }, warnings: [] });

function count(out: CoverResult, step: CoverStep): void {
  if (step.kind === "link") out.files.linked += 1;
  else if (step.kind === "file") out.files.downloaded += 1;
}

function fail(out: CoverResult, warning: string): CoverResult {
  out.files.failed += 1;
  out.warnings.push(warning);
  return out;
}

/** Predicts the counts without writing (dry runs stop here). */
export async function planDatabaseHeader(o: HeaderInput): Promise<CoverResult> {
  const out = result();
  const step = (await headerPlan(o))?.step ?? null;
  if (step?.kind === "invalid") return fail(out, step.warning);
  if (step !== null) count(out, step);
  return out;
}

async function coverOf(
  o: HeaderInput & { pageId: PageId },
  step: Exclude<CoverStep, { kind: "invalid" }>,
  mutationId: string,
): Promise<PageCover> {
  if (step.kind === "link") return step.cover;
  if (step.kind === "stored") return { v: 1, kind: "file", fileId: step.fileId };
  const { fileId } = await downloadImageFile({
    deps: o.deps,
    ctx: o.ctx,
    url: step.url,
    originPageId: o.pageId,
    externalId: step.refId,
    mutationId,
  });
  return { v: 1, kind: "file", fileId };
}

type ApplyInput = HeaderInput & { runId: string; nextOrdinal: () => number };

/** The cover to write; undefined when there is none to set or it could not be fetched (then reported). */
async function fetchedCover(o: ApplyInput & { pageId: PageId }, step: CoverStep | null, out: CoverResult): Promise<PageCover | undefined> {
  if (step === null) return undefined;
  if (step.kind === "invalid") {
    fail(out, step.warning);
    return undefined;
  }
  try {
    return await coverOf(o, step, updateMutationId(o.runId, o.nextOrdinal()));
  } catch (err) {
    if (!(err instanceof AppError) && !(err instanceof FetchError)) throw err;
    fail(out, "the database cover could not be downloaded");
    return undefined;
  }
}

/** Writes the database page's icon and cover; what cannot be fetched or set is reported. */
export async function applyDatabaseHeader(o: ApplyInput): Promise<CoverResult> {
  const out = result();
  const plan = await headerPlan(o);
  const { pageId } = o;
  if (plan === null || pageId === null) return out;
  const { icon, step } = plan;
  const cover = await fetchedCover({ ...o, pageId }, step, out);
  if (icon === undefined && cover === undefined) return out;
  try {
    await o.deps.content.pages.patch(withMutationId(o.ctx, updateMutationId(o.runId, o.nextOrdinal())), {
      pageId: PageId.parse(pageId),
      ...(icon === undefined ? {} : { icon }),
      ...(cover === undefined ? {} : { cover }),
    });
    if (cover !== undefined && step !== null && step.kind !== "invalid") count(out, step);
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    fail(out, `the database icon or cover could not be set (${err.code})`);
  }
  return out;
}
