// Notion database templates become our templates: title, icon, values, body and the database's default.
import { PageId, RowId, type CollectionId, type NotionExport, type NotionTemplate, type PropertyId, type PropertyValue } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { applyBodies } from "./bodies.ts";
import { createMutationId, generationFor, metaFor, notionExternalId, putRef, refGeneration, updateMutationId, withMutationId } from "./refs.ts";
import { mapRowProps } from "./rows.ts";
import { pageState } from "./target-state.ts";
import type { BodyPlan, ImportServiceDeps, PropertyTargets, RefBook, RowOutcome } from "./types.ts";

type TemplatesInput = {
  deps: ImportServiceDeps;
  ctx: ServiceCtx;
  export: NotionExport;
  refBook: RefBook;
  /** Rewrite templates an earlier run created. */
  refresh: boolean;
  collectionId: CollectionId;
  byName: PropertyTargets;
  runId: string;
  nextOrdinal: () => number;
};

// Kept among the row refs (a template is a page with values); the prefix keeps the two apart.
const templateExternalId = (id: string): string => `template:${notionExternalId(id)}`;

const titleOf = (template: NotionTemplate): string => template.name.slice(0, 2_000);

type Target = { externalId: string; id: PageId; created: boolean; generation: number };

const setDefault = (o: TemplatesInput, templateId: PageId) =>
  o.deps.content.collections.setDefaultTemplate(withMutationId(o.ctx, updateMutationId(o.runId, o.nextOrdinal())), {
    collectionId: o.collectionId,
    templateId,
    scope: "all",
  });

/** The page to write: a new one (with its ref), a live one on a refresh, else null. */
async function targetOf(o: TemplatesInput, template: NotionTemplate): Promise<Target | null> {
  const { deps, ctx, collectionId } = o;
  const externalId = templateExternalId(template.id);
  const ref = o.refBook.rows.get(externalId) ?? null;
  const state = ref === null ? "missing" : await pageState(deps.pages, ctx, PageId.parse(ref.targetId));
  if (state === "trashed" || (state === "live" && !o.refresh)) return null;
  if (state === "live") return { externalId, id: PageId.parse(ref?.targetId), created: false, generation: refGeneration(ref) };
  const generation = generationFor(ref);
  const { id } = await deps.content.collections.createTemplate(
    withMutationId(ctx, createMutationId("row", externalId, generation)),
    { collectionId, title: titleOf(template) },
  );
  // Before the ref: a run that fails here is retried as a creation, so the default is not lost.
  if (template.isDefault) await setDefault(o, id);
  await putRef(deps.externalRefs, ctx, { targetType: "row", externalId, targetId: id, meta: metaFor({ generation, bodyWritten: false }) });
  return { externalId, id, created: true, generation };
}

/** The title is the template's own (the page's), never a value. */
function valuesOf(template: NotionTemplate, byName: PropertyTargets): Record<PropertyId, PropertyValue> {
  const { props } = mapRowProps(template, byName);
  for (const target of byName.values()) if (target.def.type === "title") delete props[target.id];
  return props;
}

async function applyTemplate(o: TemplatesInput, template: NotionTemplate): Promise<RowOutcome | null> {
  const target = await targetOf(o, template);
  if (target === null) return null;
  const { deps, ctx } = o;
  const { externalId, id, created, generation } = target;
  const mutation = () => withMutationId(ctx, updateMutationId(o.runId, o.nextOrdinal()));
  const patch = { ...(created ? {} : { title: titleOf(template) }), ...(template.icon === undefined ? {} : { icon: template.icon }) };
  if (Object.keys(patch).length > 0) await deps.content.pages.patch(mutation(), { pageId: id, ...patch });
  const props = valuesOf(template, o.byName);
  if (Object.keys(props).length > 0) await deps.content.rows.patch(mutation(), { rowId: RowId.parse(id), props, silent: true });
  // A refresh takes Notion's current default.
  if (!created && template.isDefault) await setDefault(o, id);
  return { notionRowId: template.id, externalId, state: "live", created, generation, rowId: RowId.parse(id) };
}

/** Templates in Notion's order; their bodies are written like row bodies. */
export async function applyTemplates(o: TemplatesInput): Promise<BodyPlan> {
  const outcomes: RowOutcome[] = [];
  for (const template of o.export.templates ?? []) {
    const outcome = await applyTemplate(o, template);
    if (outcome !== null) outcomes.push(outcome);
  }
  return applyBodies({
    deps: o.deps,
    ctx: o.ctx,
    export: o.export,
    outcomes,
    refreshBodies: o.refresh,
    runId: o.runId,
    nextOrdinal: o.nextOrdinal,
  });
}
