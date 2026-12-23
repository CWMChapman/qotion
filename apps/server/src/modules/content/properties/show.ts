// A property added by an API or MCP caller has no UI to place its column, so it joins the table views here.
import type { CollectionBundle, CollectionId, CreatePropertyBody, PropertyId, PropertyResponse, PutViewBody, ViewId } from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { AppError } from "../../../errors.ts";

export interface ShowInViewsDeps {
  collections: { get(ctx: ServiceCtx, input: { collectionId: CollectionId }): Promise<CollectionBundle> };
  views: { update(ctx: ServiceCtx, input: PutViewBody & { id: ViewId; ifMatch?: number }): Promise<unknown> };
  /** Told of a column that could not be added. */
  onShowError?: (err: unknown, input: ShownProperty) => void;
}

type ShownProperty = { collectionId: CollectionId; propertyId: PropertyId };

async function appendColumn(deps: ShowInViewsDeps, ctx: ServiceCtx, target: { view: CollectionBundle["views"][number]; input: ShownProperty }): Promise<void> {
  const { view: { config, version }, input } = target;
  if (config.type !== "table" || config.visible.includes(input.propertyId)) return;
  try {
    await deps.views.update(ctx, { id: config.id, ifMatch: version, config: { ...config, visible: [...config.visible, input.propertyId] } });
  } catch (err) {
    if (!(err instanceof AppError && err.code === "STALE_VERSION")) deps.onShowError?.(err, input);
  }
}

/** Gives each write its context; a view write names its view, for a caller that needs a repeatable mutation id. */
export type NextViewCtx = (viewId?: ViewId) => ServiceCtx;

/**
 * Appends `propertyId` to every own table view that lacks it (so a replayed request changes nothing).
 * `nextCtx` gives each view write its own mutation id. Best effort, because the property is already committed:
 * it never throws. A view edited at the same moment is left as its editor has it.
 */
export async function showInTableViews(deps: ShowInViewsDeps, nextCtx: NextViewCtx, input: ShownProperty): Promise<void> {
  try {
    const { views } = await deps.collections.get(nextCtx(), { collectionId: input.collectionId });
    for (const view of views) await appendColumn(deps, nextCtx(view.config.id), { view, input });
  } catch (err) {
    deps.onShowError?.(err, input);
  }
}

export type CreateShownDeps = ShowInViewsDeps & {
  properties: { create(ctx: ServiceCtx, input: CreatePropertyBody & { collectionId: CollectionId; onReplay?: () => void }): Promise<PropertyResponse> };
};

/**
 * Creates a property and shows its column. `by.ctx` makes the create; `by.nextCtx` the view writes.
 * A replayed create writes no view, so a column hidden since the first request stays hidden.
 */
export async function createShownProperty(
  deps: CreateShownDeps,
  by: { ctx: ServiceCtx; nextCtx: () => ServiceCtx },
  input: CreatePropertyBody & { collectionId: CollectionId },
): Promise<PropertyResponse> {
  let replayed = false;
  const created = await deps.properties.create(by.ctx, { ...input, onReplay: () => void (replayed = true) });
  if (!replayed) await showInTableViews(deps, by.nextCtx, { collectionId: input.collectionId, propertyId: created.property.def.id });
  return created;
}
