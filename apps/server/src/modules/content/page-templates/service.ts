import { CollectionId, DeriveBlocksPayload, PageId, storedPageCreated, type ApplyPageTemplateBody, type ListPageTemplatesQuery, type ListPageTemplatesResponse, type PageResponse, type PageTemplate, type RowId } from "@tn/core/contracts";
import { dayKeyInZone } from "@tn/core/domain";
import * as Y from "yjs";
import { z } from "zod";
import { subjectOf, type ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { withWrite } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { op } from "../../workspaces/index.ts";
import { blocksToYDoc } from "../docs/blocks/convert.ts";
import { toServerBlock } from "../docs/write/server-block.ts";
import { destinationTeam, loadDestination } from "../pages/destination.ts";
import { enqueueDeriveRowSearch } from "../pages/duplicate-helpers.ts";
import { createOpSupport, userActor, userOnly, type OpSupport, type PageServiceDeps } from "../pages/op-support.ts";
import { positionAfter } from "../pages/position.ts";
import { currentPage } from "../pages/replay.ts";
import { hasCollectionRow, lockTree } from "../pages/repo.ts";
import { toSummary } from "../pages/summary.ts";
import { resolveDestination } from "../pages/tree-rules.ts";
import { buildTemplate, type BuiltPage } from "./build.ts";
import { PAGE_TEMPLATES } from "./catalog/index.ts";
import { previewTemplate } from "./preview.ts";
import { databasesOf, insertBuilt, type Bodies } from "./repo.ts";
import type { TemplateSpec } from "./spec.ts";

export type PageTemplateServiceDeps = PageServiceDeps & { templates?: readonly TemplateSpec[] };
export type ApplyPageTemplateInput = ApplyPageTemplateBody & { templateId: string };

/** Stored in the activity row; a replay checks it is the same request. */
const TemplateDiff = z.object({ v: z.literal(1), templateId: z.string(), templateVersion: z.number().int() });
type TemplateDiff = z.infer<typeof TemplateDiff>;

const DEFAULT_ZONE = "UTC";

/** Ids that only have to differ from each other: a preview is never stored. */
function previewIds(): () => string {
  let next = 0;
  return () => `00000000-0000-4000-8000-${(next++).toString(16).padStart(12, "0")}`;
}

function toGalleryItem(spec: TemplateSpec, o: { now: Date; zone: string }): PageTemplate {
  const today = dayKeyInZone(o.now, o.zone);
  const built = buildTemplate(spec.page, { newId: previewIds(), today });
  const { id, version, description, category } = spec;
  return { id, version, description, category, title: built.title, icon: built.icon, cover: built.cover, preview: previewTemplate(built, { ...o, today }) };
}

function bodiesOf(page: BuiltPage): Bodies {
  const bodies = new Map<PageId, Uint8Array>();
  const add = ({ id, blocks }: Pick<BuiltPage, "id" | "blocks">): void => {
    if (blocks.length > 0) bodies.set(id, Y.encodeStateAsUpdate(blocksToYDoc(blocks.map(toServerBlock))));
  };
  const walk = (current: BuiltPage): void => {
    add(current);
    current.databases.forEach((db) => db.rows.forEach(add));
    current.children.forEach(walk);
  };
  walk(page);
  return bodies;
}

async function enqueueDerives(sup: OpSupport, s: Scoped, { built, bodies }: { built: BuiltPage; bodies: Bodies }): Promise<void> {
  const { jobs } = sup.deps.write;
  for (const pageId of bodies.keys()) {
    await jobs.enqueue(s.tx, "derive-blocks", DeriveBlocksPayload.parse({ v: 1, workspaceId: s.workspaceId, pageId }), { singletonKey: pageId });
  }
  for (const db of databasesOf(built)) {
    const rowIds: RowId[] = db.rows.map((row) => row.id);
    await enqueueDeriveRowSearch(s, { jobs, collectionId: db.id, rowIds });
  }
}

type ApplyArgs = { input: ApplyPageTemplateInput; built: BuiltPage; bodies: Bodies; diff: TemplateDiff };

async function applyInTx(sup: OpSupport, ctx: ServiceCtx, { s, input, built, bodies, diff }: ApplyArgs & { s: Scoped }) {
  await lockTree(s);
  const { parent, siblings } = await loadDestination(s, input, null);
  const { teamId, parentType, parentPageId } = resolveDestination({ input, parent, movingIds: new Set(), siblings });
  // A page put into a database would sit there without being a row.
  if (parent !== null && (await hasCollectionRow(s, CollectionId.parse(parent.id)))) throw new AppError("INVALID_PARENT");
  const placement = { teamId, parentType, parentPageId, position: positionAfter(siblings, input.afterId) };
  const page = await insertBuilt(s, built, { placement, bodies, userId: userActor(ctx).userId, at: ctx.now });
  await enqueueDerives(sup, s, { built, bodies });
  const event = storedPageCreated(page.teamId, {
    pageId: page.id,
    parentType: page.parentType,
    parentPageId: page.parentPageId,
    title: page.title,
    icon: page.icon,
    position: page.position,
    version: page.version,
    hasChildren: true,
  });
  return {
    result: { page: toSummary(page) },
    activity: { verb: "page.created", targetType: "page", targetId: page.id, teamId: page.teamId, event, diff },
  };
}

/** The page template gallery: whole pages to start from (a database's own row templates live in `collections/`). */
export function createPageTemplateService({ templates = PAGE_TEMPLATES, ...deps }: PageTemplateServiceDeps) {
  const sup = createOpSupport(deps);
  const list = op<ListPageTemplatesQuery, ListPageTemplatesResponse>(
    "workspace.read",
    (ctx) => deps.access.accessFacts(subjectOf(ctx)),
    userOnly(async (ctx, { zone = DEFAULT_ZONE }) => ({ templates: templates.map((spec) => toGalleryItem(spec, { now: ctx.now, zone })) })),
  );
  const apply = op<ApplyPageTemplateInput, PageResponse>(
    "page.create",
    async (ctx, input) => sup.teamFacts(ctx, await destinationTeam(sup, ctx, input)),
    userOnly(async (ctx, input) => {
      const spec = templates.find((template) => template.id === input.templateId);
      if (spec === undefined) throw new AppError("NOT_FOUND");
      const diff: TemplateDiff = { v: 1, templateId: spec.id, templateVersion: spec.version };
      // Built and encoded before the transaction, which holds the workspace's tree lock.
      const built = buildTemplate(spec.page, { newId: deps.newId, today: dayKeyInZone(ctx.now, input.zone ?? DEFAULT_ZONE) });
      const bodies = bodiesOf(built);
      return withWrite(deps.write, ctx, {
        intent: { verb: "page.created", targetType: "page" },
        run: (_tx, s) => applyInTx(sup, ctx, { s, input, built, bodies, diff }),
        replay: async (_tx, s, prior) => {
          const stored = TemplateDiff.safeParse(prior.diff);
          if (!stored.success || stored.data.templateId !== spec.id) throw new AppError("IDEMPOTENCY_CONFLICT");
          return { page: toSummary(await currentPage(s, prior.targetId)) };
        },
      });
    }),
  );
  return { list, apply };
}

export type PageTemplateService = ReturnType<typeof createPageTemplateService>;
