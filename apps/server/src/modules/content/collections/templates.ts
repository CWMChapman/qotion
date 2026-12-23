import { and, eq } from "drizzle-orm";
import { PageId, type ListTemplatesResponse, type TemplateSummary } from "@tn/core/contracts";
import { richTextFromPlain } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { redactActivityTitles } from "../../../db/activity.ts";
import { withWrite } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { op, type Op } from "../../workspaces/index.ts";
import { clonePageDoc } from "../pages/duplicate-doc.ts";
import { copyTitle, duplicateLinkedViews, enqueueDeriveBlocks, insertDuplicatedPageRow } from "../pages/duplicate-helpers.ts";
import { userActor, userOnly, type OpSupport } from "../pages/op-support.ts";
import { positionAfter, positionLast } from "../pages/position.ts";
import { deleteSubtree, insertPage, type PageRow } from "../pages/repo.ts";
import { collections, pages } from "../pages/tables.ts";
import { loadCollectionSchema, type CollectionSchema } from "../schema/read.ts";
import { redactRowActivity } from "../schema/redact.ts";
import type { CollectionServiceDeps } from "./deps.ts";
import { toTemplate, listTemplatePages, readTemplate, listResponse, lockDatabase, changed, databaseFacts, type CollectionInput, type CreateTemplateInput, type MoveTemplateInput, type TemplateInput } from "./templates-shared.ts";
import { setDefaultOp } from "./templates-default.ts";

// Templates are pages with `parent_type = 'template'`: row and tree queries never match them.
function listOp(sup: OpSupport): Op<CollectionInput, ListTemplatesResponse> {
  return op(
    "page.read",
    databaseFacts(sup),
    userOnly(async (ctx, input) => {
      const read = sup.read(ctx);
      const schema = await loadCollectionSchema(read, input.collectionId);
      if (schema === null || schema.trashedAt !== null) throw new AppError("NOT_FOUND");
      return listResponse(read, input.collectionId);
    }),
  );
}

function createOp(sup: OpSupport, deps: CollectionServiceDeps): Op<CreateTemplateInput, TemplateSummary> {
  return op(
    "page.update",
    databaseFacts(sup),
    userOnly((ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "template.create", targetType: "template" },
        run: async (_tx, s) => {
          const schema = await lockDatabase(s, input.collectionId);
          const siblings = await listTemplatePages(s, schema.id);
          const page = await insertPage(s, {
            id: PageId.parse(deps.newId()),
            teamId: schema.teamId,
            parentType: "template",
            parentPageId: null,
            collectionId: schema.id,
            title: input.title ?? "",
            position: positionLast(siblings),
            createdBy: userActor(ctx).userId,
            at: ctx.now,
          });
          const event = await changed(ctx, s, schema);
          return {
            result: toTemplate(page),
            activity: { verb: "template.create", targetType: "template", targetId: page.id, teamId: schema.teamId, event },
          };
        },
        replay: async (_tx, s, prior) =>
          toTemplate(await readTemplate(s, { collectionId: input.collectionId, templateId: PageId.parse(prior.targetId) })),
      }),
    ),
  );
}

type CopyArgs = { ctx: ServiceCtx; deps: CollectionServiceDeps; schema: CollectionSchema; source: PageRow };

/** The copy lands right after its source, same values, format and body (no comments, D7). */
async function copyTemplate(s: Scoped, { ctx, deps, schema, source }: CopyArgs): Promise<PageRow> {
  const siblings = await listTemplatePages(s, schema.id);
  const title = source.title === "" ? "" : copyTitle(source.title);
  const [raw] = await s.tx.orm
    .select({ properties: pages.properties })
    .from(pages)
    .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, source.id)));
  const stored = typeof raw?.properties === "object" && raw.properties !== null ? raw.properties : {};
  const titleValue =
    schema.titlePropertyId === null || title === "" ? {} : { [schema.titlePropertyId]: richTextFromPlain(title) };
  const dupCtx = { actorUserId: userActor(ctx).userId, at: ctx.now, newId: deps.newId, jobs: deps.write.jobs };
  const copy = await insertDuplicatedPageRow(s, {
    id: PageId.parse(deps.newId()),
    source,
    parentType: "template",
    parentPageId: null,
    collectionId: schema.id,
    title,
    position: positionAfter(siblings, source.id),
    properties: { ...stored, ...titleValue },
    actorUserId: dupCtx.actorUserId,
    at: ctx.now,
  });
  const linkedViewMap = await duplicateLinkedViews(s, { ctx: dupCtx, sourcePageId: source.id, targetPageId: copy.id });
  await clonePageDoc(s, { sourcePageId: source.id, targetPageId: copy.id, inlineDbMap: new Map(), linkedViewMap, at: ctx.now });
  await enqueueDeriveBlocks(s, deps.write.jobs, copy.id);
  return copy;
}

function duplicateOp(sup: OpSupport, deps: CollectionServiceDeps): Op<TemplateInput, TemplateSummary> {
  return op(
    "page.update",
    databaseFacts(sup),
    userOnly(async (ctx, input) => {
      // Before the write transaction: a store takes its own `page_docs` row lock.
      await deps.flushDocs?.([input.templateId]);
      return withWrite(deps.write, ctx, {
        intent: { verb: "template.duplicate", targetType: "template" },
        run: async (_tx, s) => {
          const schema = await lockDatabase(s, input.collectionId);
          const source = await readTemplate(s, input);
          const copy = await copyTemplate(s, { ctx, deps, schema, source });
          const event = await changed(ctx, s, schema);
          return {
            result: toTemplate(copy),
            activity: { verb: "template.duplicate", targetType: "template", targetId: copy.id, teamId: schema.teamId, event },
          };
        },
        replay: async (_tx, s, prior) =>
          toTemplate(await readTemplate(s, { collectionId: input.collectionId, templateId: PageId.parse(prior.targetId) })),
      });
    }),
  );
}

/** A hard delete (templates have no trash). The body's file references go with the page row, as in a purge. */
function removeOp(sup: OpSupport, deps: CollectionServiceDeps): Op<TemplateInput, Record<string, never>> {
  return op(
    "page.update",
    databaseFacts(sup),
    userOnly(async (ctx, input) => {
      const result = await withWrite<Record<string, never>>(deps.write, ctx, {
        intent: { verb: "template.delete", targetType: "template", targetId: input.templateId },
        run: async (_tx, s) => {
          const schema = await lockDatabase(s, input.collectionId);
          const template = await readTemplate(s, input);
          await deleteSubtree(s, [template.id]);
          await redactActivityTitles(s.tx, s.workspaceId, [template.id]);
          await redactRowActivity(s, { workspaceId: s.workspaceId, targetIds: [template.id] });
          await s.tx.orm
            .update(collections)
            .set({ defaultTemplateId: null })
            .where(
              and(
                eq(collections.workspaceId, s.workspaceId),
                eq(collections.id, schema.id),
                eq(collections.defaultTemplateId, template.id),
              ),
            );
          const event = await changed(ctx, s, schema);
          return {
            result: {},
            activity: { verb: "template.delete", targetType: "template", targetId: template.id, teamId: schema.teamId, event },
          };
        },
        replay: async () => ({}),
      });
      await sup.deps.hooks.emitPagesAccessChanged([input.templateId]);
      return result;
    }),
  );
}

function moveOp(sup: OpSupport, deps: CollectionServiceDeps): Op<MoveTemplateInput, ListTemplatesResponse> {
  return op(
    "page.update",
    databaseFacts(sup),
    userOnly((ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "template.move", targetType: "template", targetId: input.templateId },
        run: async (_tx, s) => {
          const schema = await lockDatabase(s, input.collectionId);
          const template = await readTemplate(s, input);
          const rest = (await listTemplatePages(s, schema.id)).filter((t) => t.id !== template.id);
          const after = input.afterTemplateId;
          const position = positionAfter(rest, after);
          await s.tx.orm
            .update(pages)
            .set({ position })
            .where(and(eq(pages.workspaceId, s.workspaceId), eq(pages.id, template.id)));
          const event = await changed(ctx, s, schema);
          return {
            result: await listResponse(s, schema.id),
            activity: { verb: "template.move", targetType: "template", targetId: template.id, teamId: schema.teamId, event },
          };
        },
        replay: async (_tx, s) => listResponse(s, input.collectionId),
      }),
    ),
  );
}

export function createTemplateOps(sup: OpSupport, deps: CollectionServiceDeps) {
  return {
    listTemplates: listOp(sup),
    createTemplate: createOp(sup, deps),
    duplicateTemplate: duplicateOp(sup, deps),
    deleteTemplate: removeOp(sup, deps),
    moveTemplate: moveOp(sup, deps),
    setDefaultTemplate: setDefaultOp(sup, deps),
  };
}
