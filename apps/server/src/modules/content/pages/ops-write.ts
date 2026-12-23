import {
  CollectionId,
  PageCover,
  PageId,
  StoredPageMoved,
  storedPageCreated,
  storedPageMoved,
  storedPageUpdated,
  type CreatePageInput,
  type MovePageInput,
  type MovePageResponse,
  type PageResponse,
  type PatchPageInput,
} from "@tn/core/contracts";
import { can } from "@tn/core/domain";
import { actorId, type ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { withWrite } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { findImageFile } from "../../files/index.ts";
import { op, type Op } from "../../workspaces/index.ts";
import { enqueueDeriveBlocks } from "./duplicate-helpers.ts";
import { destinationTeam, loadDestination } from "./destination.ts";
import { userActor, userOnly, type OpSupport } from "./op-support.ts";
import { positionAfter } from "./position.ts";
import {
  descendantIds,
  getPageLocked,
  hasCollectionRow,
  insertPage,
  lockTree,
  moveSubtree,
  updatePage,
  type PageFieldsPatch,
  type PageRow,
} from "./repo.ts";
import { currentPage } from "./replay.ts";
import { toSummary } from "./summary.ts";
import { resolveDestination } from "./tree-rules.ts";

export type PageIdInput = { pageId: PageId };
export type PatchPageServiceInput = PatchPageInput &
  PageIdInput & {
    ifMatch?: number;
    /** Importer only (the route schema is strict): the page's last-edited instant; activity keeps the real time. */
    importUpdatedAt?: Date;
  };
export type MovePageServiceInput = MovePageInput & PageIdInput;
/** MCP only (the route schema is strict): `append` ignores `afterId` and lands after the last sibling, read under the tree lock. */
export type CreatePageServiceInput = CreatePageInput & { append?: boolean };

export function createOp(sup: OpSupport): Op<CreatePageServiceInput, PageResponse> {
  const { deps } = sup;
  return op(
    "page.create",
    async (ctx, input) => sup.teamFacts(ctx, await destinationTeam(sup, ctx, input)),
    userOnly((ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "page.created", targetType: "page" },
        run: async (_tx, s) => {
          await lockTree(s);
          const { parent, siblings } = await loadDestination(s, input, null);
          const afterId = input.append ? (siblings.at(-1)?.id ?? null) : input.afterId;
          const dest = resolveDestination({ input: { ...input, afterId }, parent, movingIds: new Set(), siblings });
          const page = await insertPage(s, {
            id: PageId.parse(deps.newId()),
            teamId: dest.teamId,
            parentType: dest.parentType,
            parentPageId: dest.parentPageId,
            title: input.title ?? "",
            position: positionAfter(siblings, afterId),
            createdBy: userActor(ctx).userId,
            at: ctx.now,
          });
          const event = storedPageCreated(page.teamId, {
            pageId: page.id,
            parentType: page.parentType,
            parentPageId: page.parentPageId,
            title: page.title,
            position: page.position,
            version: page.version,
          });
          const activity = { verb: "page.created", targetType: "page", targetId: page.id, teamId: page.teamId, event };
          return { result: { page: toSummary(page) }, activity };
        },
        replay: async (_tx, s, prior) => ({ page: toSummary(await currentPage(s, prior.targetId)) }),
      }),
    ),
  );
}

function changedFields(input: PatchPageInput): PageFieldsPatch {
  return {
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.icon === undefined ? {} : { icon: input.icon }),
    ...(input.fullWidth === undefined ? {} : { fullWidth: input.fullWidth }),
    ...(input.smallText === undefined ? {} : { smallText: input.smallText }),
    ...(input.cover === undefined ? {} : { cover: input.cover }),
  };
}

/**
 * A new cover must be well formed. A file is read through its origin page, so it must be an image uploaded to this
 * page, or the file this page already shows (a duplicate keeps its source's cover and may reposition it).
 */
async function assertCover(ctx: ServiceCtx, { s, page, cover }: { s: Scoped; page: PageRow; cover: PageCover | null | undefined }): Promise<void> {
  if (cover === undefined || cover === null) return;
  if (!PageCover.safeParse(cover).success) throw new AppError("VALIDATION_FAILED", "Invalid cover");
  if (cover.kind !== "file") return;
  if (page.cover?.kind === "file" && page.cover.fileId === cover.fileId) return;
  const file = await findImageFile(s.tx.orm, ctx.workspaceId, cover.fileId);
  if (file?.originPageId !== page.id) throw new AppError("VALIDATION_FAILED", "The cover must be an image uploaded to this page");
}

function assertImportUpdatedAt(at: Date | undefined, now: Date): void {
  // Written so that an invalid date (NaN) fails too.
  if (at !== undefined && !(at <= now)) throw new AppError("VALIDATION_FAILED", "importUpdatedAt must not be in the future");
}

async function patchInTx(sup: OpSupport, ctx: ServiceCtx, { s, input }: { s: Scoped; input: PatchPageServiceInput }) {
  const current = await getPageLocked(s, input.pageId);
  if (current === null) throw new AppError("NOT_FOUND");
  if (current.trashedAt !== null) throw new AppError("PAGE_TRASHED");
  if (input.ifMatch !== undefined && input.ifMatch !== current.version) throw new AppError("STALE_VERSION");
  const changed = changedFields(input);
  await assertCover(ctx, { s, page: current, cover: changed.cover });
  assertImportUpdatedAt(input.importUpdatedAt, ctx.now);
  const page = await updatePage(s, current.id, { ...changed, updatedBy: actorId(ctx.actor), at: input.importUpdatedAt ?? ctx.now });
  // Derive owns the page's file references (body files plus the cover's).
  if (changed.cover !== undefined) await enqueueDeriveBlocks(s, sup.deps.write.jobs, page.id);
  const event = storedPageUpdated(page.teamId, { pageId: page.id, version: page.version, changed });
  const activity = { verb: "page.updated", targetType: "page", targetId: page.id, teamId: page.teamId, event };
  return { result: { page: toSummary(page) }, activity };
}

export function patchOp(sup: OpSupport): Op<PatchPageServiceInput, PageResponse> {
  const { deps } = sup;
  return op(
    "page.update",
    (ctx, input) => sup.pageFacts(ctx, input.pageId),
    userOnly(async (ctx, input) => {
      if (Object.keys(changedFields(input)).length === 0) {
        const row = await currentPage(sup.read(ctx), input.pageId);
        if (row.trashedAt !== null) throw new AppError("PAGE_TRASHED");
        return { page: toSummary(row) };
      }
      return withWrite(deps.write, ctx, {
        intent: { verb: "page.updated", targetType: "page", targetId: input.pageId },
        run: (_tx, s) => patchInTx(sup, ctx, { s, input }),
        replay: async (_tx, s, prior) => ({ page: toSummary(await currentPage(s, prior.targetId)) }),
      });
    }),
  );
}

async function moveInTx(ctx: ServiceCtx, s: Scoped, input: MovePageServiceInput) {
  await lockTree(s);
  const page = await getPageLocked(s, input.pageId);
  if (page === null) throw new AppError("NOT_FOUND");
  if (page.trashedAt !== null) throw new AppError("PAGE_TRASHED");
  if (page.isTemplate) throw new AppError("INVALID_PARENT");
  const ids = await descendantIds(s, page.id);
  const { parent, siblings } = await loadDestination(s, input, page.id);
  // A page moved into a database (full-page or inline) would sit there without being a row.
  if (parent !== null && (await hasCollectionRow(s, CollectionId.parse(parent.id)))) throw new AppError("INVALID_PARENT");
  const dest = resolveDestination({ input, parent, movingIds: new Set(ids), siblings });
  const placement = { parentType: dest.parentType, parentPageId: dest.parentPageId, position: positionAfter(siblings, input.afterId) };
  const moved = await moveSubtree(s, { rootId: page.id, ids, teamId: dest.teamId, placement, updatedBy: actorId(ctx.actor), at: ctx.now });
  const event = storedPageMoved(dest.teamId, {
    pageId: moved.id,
    fromTeamId: page.teamId,
    parentType: moved.parentType,
    parentPageId: moved.parentPageId,
    position: moved.position,
    version: moved.version,
    movedIds: ids,
  });
  const activity = { verb: "page.moved", targetType: "page", targetId: moved.id, teamId: dest.teamId, fromTeamId: page.teamId, event };
  return { result: { page: toSummary(moved), movedIds: ids }, activity };
}

export function moveOp(sup: OpSupport): Op<MovePageServiceInput, MovePageResponse> {
  const { deps } = sup;
  return op(
    "page.move",
    (ctx, input) => sup.pageFacts(ctx, input.pageId),
    userOnly(async (ctx, input) => {
      // Moving needs `page.move` in the source team (the op) and in the destination team (here).
      const destination = await sup.teamFacts(ctx, await destinationTeam(sup, ctx, input));
      if (!can(userActor(ctx), "page.move", destination)) throw new AppError("FORBIDDEN");
      const result = await withWrite(deps.write, ctx, {
        intent: { verb: "page.moved", targetType: "page", targetId: input.pageId },
        run: (_tx, s) => moveInTx(ctx, s, input),
        replay: async (_tx, s, prior) => ({
          page: toSummary(await currentPage(s, prior.targetId)),
          movedIds: StoredPageMoved.parse(prior.event).movedIds,
        }),
      });
      await deps.hooks.emitPagesAccessChanged(result.movedIds);
      return result;
    }),
  );
}
