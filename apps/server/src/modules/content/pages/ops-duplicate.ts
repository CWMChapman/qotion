import {
  CollectionId,
  PageId,
  RowId,
  storedPageCreated,
  storedRowCreated,
  type DuplicatePageInput,
  type DuplicatePageResponse,
} from "@tn/core/contracts";
import { z } from "zod";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { withWrite } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { op, type Op } from "../../workspaces/index.ts";
import { listRowPositions } from "../rows/repo.ts";
import { lockDbPage } from "../schema/locks.ts";
import { relationGrants, type RelationGrants } from "../rows/row-relations.ts";
import { loadCollectionSchema } from "../schema/read.ts";
import { duplicatePageTree, duplicateRowPage } from "./duplicate.ts";
import { listDuplicateSourceIds } from "./duplicate-sources.ts";
import { userActor, userOnly, type OpSupport } from "./op-support.ts";
import { positionAfter } from "./position.ts";
import { getPage, getPageLocked, hasCollectionRow, listChildrenPositions, lockTree } from "./repo.ts";
import { currentPage } from "./replay.ts";
import { toSummary } from "./summary.ts";

export type DuplicatePageServiceInput = DuplicatePageInput & { pageId: PageId };

const DuplicateDiff = z.object({ v: z.literal(1), copiedIds: z.array(PageId) });

async function duplicateInTx(
  sup: OpSupport,
  o: { actorUserId: string; s: Scoped; input: DuplicatePageServiceInput; grants: RelationGrants },
) {
  const { deps } = sup;
  const { s, input } = o;
  await lockTree(s);
  const source = await getPageLocked(s, input.pageId);
  if (source === null) throw new AppError("NOT_FOUND");
  if (source.isTemplate) throw new AppError("INVALID_PARENT");
  if (source.trashedAt !== null) throw new AppError("PAGE_TRASHED");

  const includeChildren = input.includeChildren ?? true;
  const dupCtx = { actorUserId: o.actorUserId, at: deps.now(), newId: deps.newId, jobs: deps.write.jobs, relationGrants: o.grants };

  if (source.parentType === "collection" && source.collectionId !== null) {
    const collectionId = CollectionId.parse(source.collectionId);
    await lockDbPage(s, PageId.parse(collectionId), "share");
    const schema = await loadCollectionSchema(s, collectionId);
    if (schema === null || schema.trashedAt !== null) throw new AppError("PAGE_TRASHED");
    const siblings = await listRowPositions(s, collectionId);
    const { root, copiedIds } = await duplicateRowPage(s, dupCtx, {
      source,
      collectionId,
      titlePropertyId: schema.titlePropertyId,
      siblings,
      includeChildren,
    });
    const event = storedRowCreated(root.teamId, {
      collectionId,
      rowId: RowId.parse(root.id),
      version: root.version,
    });
    return {
      result: { page: toSummary(root), copiedIds },
      activity: { verb: "page.duplicated", targetType: "page", targetId: root.id, teamId: root.teamId, event, diff: { v: 1, copiedIds } },
    };
  }

  const siblings = await listChildrenPositions(s, { teamId: source.teamId, parentPageId: source.parentPageId });
  const isFullPageDb = await hasCollectionRow(s, CollectionId.parse(source.id));
  const { root, copiedIds } = await duplicatePageTree(s, dupCtx, {
    source,
    position: positionAfter(siblings, source.id),
    includeChildren,
    isFullPageDb,
  });
  const event = storedPageCreated(root.teamId, {
    pageId: root.id,
    parentType: root.parentType,
    parentPageId: root.parentPageId,
    title: root.title,
    icon: root.icon,
    position: root.position,
    version: root.version,
    ...(copiedIds.length > 1 ? { hasChildren: true } : {}),
  });
  return {
    result: { page: toSummary(root), copiedIds },
    activity: { verb: "page.duplicated", targetType: "page", targetId: root.id, teamId: root.teamId, event, diff: { v: 1, copiedIds } },
  };
}

/** The copy is made from `page_docs`, so the source pages' live edits are stored first. */
async function flushBeforeCopy(sup: OpSupport, ctx: ServiceCtx, input: DuplicatePageServiceInput): Promise<void> {
  const { flushDocs } = sup.deps;
  if (flushDocs === undefined) {
    console.warn(JSON.stringify({ level: "warn", msg: "duplicate: no live collab docs, copying persisted state", pageId: input.pageId }));
    return;
  }
  const includeChildren = input.includeChildren ?? true;
  await flushDocs(await listDuplicateSourceIds(sup.read(ctx), { rootId: input.pageId, includeChildren }));
}

/** Read before the write: access reads use their own connection. Only a row's copy writes to relation targets. */
async function rowGrants(sup: OpSupport, ctx: ServiceCtx, pageId: PageId): Promise<RelationGrants> {
  const read = sup.read(ctx);
  const source = await getPage(read, pageId);
  if (source === null || source.collectionId === null) return new Map();
  const schema = await loadCollectionSchema(read, CollectionId.parse(source.collectionId));
  if (schema === null) return new Map();
  return relationGrants(sup.deps, ctx, { read, schema, names: schema.properties.map((p) => p.id) });
}

export function duplicateOp(sup: OpSupport): Op<DuplicatePageServiceInput, DuplicatePageResponse> {
  const { deps } = sup;
  return op(
    "page.create",
    (ctx, input) => sup.pageFacts(ctx, input.pageId),
    userOnly(async (ctx, input) => {
      // Before the write transaction: a store takes its own `page_docs` row lock.
      await flushBeforeCopy(sup, ctx, input);
      const grants = await rowGrants(sup, ctx, input.pageId);
      return withWrite(deps.write, ctx, {
        intent: { verb: "page.duplicated", targetType: "page" },
        run: (_tx, s) => duplicateInTx(sup, { actorUserId: userActor(ctx).userId, s, input, grants }),
        replay: async (_tx, s, prior) => ({
          page: toSummary(await currentPage(s, prior.targetId)),
          copiedIds: DuplicateDiff.parse(prior.diff).copiedIds,
        }),
      });
    }),
  );
}
