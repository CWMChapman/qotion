// What follows a page made from a template: show it, move the blank page it replaces to Trash, and offer one Undo.
import type { PageId, PageSummary } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { navigate, pagePath } from "../../common/routing/index.ts";
import { overlayReleased, toastStore } from "../../common/ui/index.ts";
import { offerUndo } from "../../common/undo/index.ts";
import { templatesApi, type TemplatesApi, type TemplatesContext } from "./api.ts";
import type { ReplacedPage } from "./store.ts";

export interface PlacePageInput {
  ctx: TemplatesContext;
  page: PageSummary;
  ws: { n: string; slug: string };
  replaces: ReplacedPage | null;
  /** Reads the page tree again. */
  reload: () => Promise<void>;
  /** The user left the gallery before the page was made: it is offered with Undo, and nothing else moves. */
  late?: boolean;
  /** The server's word that the replaced page is blank; the open editor is asked here, last. */
  blank: boolean;
  api?: Pick<TemplatesApi, "trash" | "restore">;
}

/** The replaced page, when the server and the open editor both call it blank. Asked last: someone may just have typed. */
function pageToTrash({ replaces, blank, late }: PlacePageInput): PageId | null {
  if (late === true || !blank || replaces === null) return null;
  return replaces.isBlank() ? replaces.pageId : null;
}

async function trashNew({ ctx, page, api = templatesApi }: PlacePageInput): Promise<void> {
  try {
    await api.trash(ctx, page.id);
  } catch (error) {
    // Someone else was first: that is what the user asked for.
    if (!(error instanceof ApiError && error.code === "PAGE_TRASHED")) throw error;
  }
}

async function tryTrash(input: PlacePageInput, pageId: PageId): Promise<boolean> {
  try {
    await (input.api ?? templatesApi).trash(input.ctx, pageId);
    return true;
  } catch {
    return false;
  }
}

async function undoPlace(input: PlacePageInput, { trashed, backTo }: { trashed: PageId | null; backTo: string }): Promise<void> {
  const { ctx, page, ws, reload, api = templatesApi } = input;
  try {
    // The blank page first: if either call fails, no page is lost.
    if (trashed !== null) await api.restore(ctx, trashed);
    await trashNew(input);
    if (window.location.pathname === pagePath(ws, page.id)) navigate(backTo, { replace: true });
  } catch {
    toastStore.show({ message: "Couldn't undo. The page is still there." });
  }
  await reload();
}

export async function placeNewPage(input: PlacePageInput): Promise<void> {
  const { page, ws, replaces, reload, late = false } = input;
  const from = `${window.location.pathname}${window.location.search}`;
  // On a phone the gallery has a history entry of its own; replacing that one would leave the blank page under Back.
  if (!late) await overlayReleased();
  const blank = pageToTrash(input);
  if (!late) navigate(pagePath(ws, page.id), { replace: blank !== null });
  const trashed = blank !== null && (await tryTrash(input, blank)) ? blank : null;
  const kept = replaces !== null && trashed === null && !late;
  offerUndo({
    pageId: page.id,
    message: kept ? `Added “${page.title}”. Your other page was kept.` : `Added “${page.title}”`,
    run: () => undoPlace(input, { trashed, backTo: from }),
  });
  await reload();
}
