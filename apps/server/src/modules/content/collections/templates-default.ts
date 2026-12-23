// The default template of one view or of all of a database's views.
import { and, eq, isNull } from "drizzle-orm";
import { PageId, storedViewUpdated, type ListTemplatesResponse, ViewId } from "@tn/core/contracts";
import { can } from "@tn/core/domain";
import type { ServiceCtx } from "../../../db/ctx.ts";
import type { Scoped } from "../../../db/scoped.ts";
import { withWrite } from "../../../db/withWrite.ts";
import { AppError } from "../../../errors.ts";
import { createWorkspaceAccess, op, type Op } from "../../workspaces/index.ts";
import { createPagesPort } from "../pages/access.ts";
import { userActor, userOnly, type OpSupport } from "../pages/op-support.ts";
import { collections } from "../pages/tables.ts";
import type { CollectionSchema } from "../schema/read.ts";
import { views } from "../schema/tables.ts";
import { viewFacts } from "../views/access.ts";
import { getView, updateView } from "../views/repo.ts";
import type { CollectionServiceDeps } from "./deps.ts";
import { readTemplate, listResponse, lockDatabase, changed, databaseFacts, type SetDefaultTemplateInput } from "./templates-shared.ts";

type DefaultArgs = { ctx: ServiceCtx; deps: CollectionServiceDeps; schema: CollectionSchema };

/** "For this view": the view's own config holds it (`null` = Empty). Clients get the view itself. */
async function setViewDefault(s: Scoped, { ctx, deps, schema }: DefaultArgs, o: { viewId: ViewId; templateId: PageId | null }) {
  const view = await getView(s, o.viewId, { lock: "update" });
  if (view === null || view.collectionId !== schema.id) throw new AppError("NOT_FOUND");
  let teamId = schema.teamId;
  if (view.hostPageId !== null) {
    // A linked view belongs to its host page: it needs edit rights there as well.
    // On the open transaction: a second pooled connection from here can deadlock the pool.
    const onTx = { access: createWorkspaceAccess({ orm: s.tx.orm }), pagesPort: createPagesPort({ orm: s.tx.orm }) };
    const facts = await viewFacts({ ...deps, ...onTx }, ctx, { collectionId: schema.id, hostPageId: view.hostPageId });
    if (!can(userActor(ctx), "page.update", facts)) throw new AppError("FORBIDDEN");
    teamId = facts.team?.id ?? teamId;
  }
  const config = { ...view.config, defaultTemplateId: o.templateId };
  const updated = await updateView(s, { id: view.id, config, ifMatch: view.version, at: ctx.now });
  if (updated === "stale" || updated === "missing") throw new AppError("STALE_VERSION");
  const { collectionId, hostPageId, version } = updated;
  const wire = { collectionId, hostPageId, config: updated.config, position: updated.position, version };
  return storedViewUpdated(teamId, { collectionId, viewId: updated.id, hostPageId, version, ...(hostPageId === null ? { view: wire } : {}) });
}

/**
 * "For all views": the database holds it and the choice of each of its own views is dropped. Linked views
 * belong to their host pages (edit rights, `view.updated`), so they keep their own choice.
 */
async function setDatabaseDefault(s: Scoped, { ctx, schema }: DefaultArgs, templateId: PageId | null): Promise<void> {
  await s.tx.orm
    .update(collections)
    .set({ defaultTemplateId: templateId })
    .where(and(eq(collections.workspaceId, s.workspaceId), eq(collections.id, schema.id)));
  const ids = await s.tx.orm
    .select({ id: views.id })
    .from(views)
    .where(and(eq(views.workspaceId, s.workspaceId), eq(views.collectionId, schema.id), isNull(views.hostPageId)));
  for (const { id } of ids) {
    const view = await getView(s, ViewId.parse(id), { lock: "update" });
    if (view === null || view.config.defaultTemplateId === undefined) continue;
    const config = { ...view.config };
    delete config.defaultTemplateId;
    await updateView(s, { id: view.id, config, ifMatch: view.version, at: ctx.now });
  }
}

export function setDefaultOp(sup: OpSupport, deps: CollectionServiceDeps): Op<SetDefaultTemplateInput, ListTemplatesResponse> {
  return op(
    "page.update",
    databaseFacts(sup),
    userOnly((ctx, input) =>
      withWrite(deps.write, ctx, {
        intent: { verb: "template.set_default", targetType: "collection", targetId: input.collectionId },
        run: async (_tx, s) => {
          const schema = await lockDatabase(s, input.collectionId);
          const { templateId, viewId, scope } = input;
          if (templateId !== null) await readTemplate(s, { collectionId: schema.id, templateId });
          const args = { ctx, deps, schema };
          let event;
          if (scope === "view") {
            if (viewId === undefined) throw new AppError("VALIDATION_FAILED", "scope view needs viewId");
            event = await setViewDefault(s, args, { viewId, templateId });
          } else {
            await setDatabaseDefault(s, args, templateId);
            event = await changed(ctx, s, schema);
          }
          return {
            result: await listResponse(s, schema.id),
            activity: { verb: "template.set_default", targetType: "collection", targetId: schema.id, teamId: schema.teamId, event },
          };
        },
        replay: async (_tx, s) => listResponse(s, input.collectionId),
      }),
    ),
  );
}
