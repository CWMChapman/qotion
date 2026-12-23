import {
  ViewConfig,
  ViewId,
  type CollectionBundle,
  type CollectionId,
  type NotionExport,
  type NotionView,
  type View,
  type ViewConfigInput,
} from "@tn/core/contracts";
import type { ServiceCtx } from "../../../db/ctx.ts";
import { mapView, unsupportedViewType, type UnsupportedKind } from "../map/views.ts";
import { createMutationId, generationFor, metaFor, putRef, refGeneration, updateMutationId, withMutationId } from "./refs.ts";
import type {
  Counts,
  ImportServiceDeps,
  PropertyTargets,
  RefBook,
  UnsupportedItem,
  ViewPlan,
  ViewPlanEntry,
} from "./types.ts";

const emptyCounts = (): Counts => ({ created: 0, updated: 0, unchanged: 0, skipped: 0 });

const REPORT_KIND: Record<UnsupportedKind, UnsupportedItem["kind"]> = {
  view: "view",
  visible: "view",
  width: "view",
  sort: "view",
  group: "view",
  filter: "filter",
  quickFilter: "view",
  calendarBy: "view",
  cardLayout: "view",
  cardPreview: "view",
  cardSize: "view",
};

function viewConfigInput(config: ViewConfig): ViewConfigInput {
  return {
    visible: config.visible,
    widths: config.widths,
    sorts: config.sorts,
    quickFilters: config.quickFilters,
    ...(config.filter === undefined ? {} : { filter: config.filter }),
    ...(config.group === undefined ? {} : { group: config.group }),
    ...(config.calendarBy === undefined ? {} : { calendarBy: config.calendarBy }),
    ...(config.cardLayout === undefined ? {} : { cardLayout: config.cardLayout }),
    ...(config.cardPreview === undefined ? {} : { cardPreview: config.cardPreview }),
    ...(config.cardSize === undefined ? {} : { cardSize: config.cardSize }),
    ...(config.colorColumns === undefined ? {} : { colorColumns: config.colorColumns }),
  };
}

function viewIds(byName: PropertyTargets) {
  return {
    propertyId: (name: string): string | undefined => byName.get(name)?.id,
    optionId: (property: string, option: string): string | undefined => byName.get(property)?.optionIdsByName.get(option),
  };
}

function mapUnsupported(unsupported: ReturnType<typeof mapView>["unsupported"]): UnsupportedItem[] {
  return unsupported.map((u) => ({ kind: REPORT_KIND[u.kind], name: u.ref, notionType: u.kind, detail: u.reason }));
}

type OneInput = {
  view: NotionView;
  index: number;
  collectionAction: "create" | "update" | "skip";
  live: Map<string, View>;
  defaultView: View | undefined;
  refBook: RefBook;
  byName: PropertyTargets;
  refreshViews: boolean;
  newId: () => string;
};

function defaultTarget(view: View | undefined): { id: string | null; version: number | null } {
  if (view === undefined) return { id: null, version: null };
  return { id: view.config.id, version: view.version };
}

function liveEntry(o: { view: NotionView; liveView: View; refreshViews: boolean; config: ViewConfig; generation: number }): { entry: ViewPlanEntry; count: keyof Counts } {
  const action = o.refreshViews ? "update" : "unchanged";
  return {
    entry: { notionId: o.view.id, name: o.config.name, action, generation: o.generation, targetId: o.liveView.config.id, version: o.liveView.version, config: o.config },
    count: action === "update" ? "updated" : "unchanged",
  };
}

function planOneView(o: OneInput): { entry: ViewPlanEntry; count: keyof Counts; unsupported: UnsupportedItem[] } {
  const ref = o.refBook.views.get(o.view.id) ?? null;
  const mapped = mapView(o.view, viewIds(o.byName), o.newId);
  const unsupported = mapUnsupported(mapped.unsupported);
  const liveView = ref === null ? undefined : o.live.get(ViewId.parse(ref.targetId));
  if (liveView !== undefined) {
    const planned = liveEntry({ view: o.view, liveView, refreshViews: o.refreshViews, config: mapped.config, generation: refGeneration(ref) });
    return { ...planned, unsupported };
  }
  const generation = generationFor(ref);
  if (o.index === 0 && o.collectionAction === "create") {
    const target = defaultTarget(o.defaultView);
    return {
      entry: { notionId: o.view.id, name: mapped.config.name, action: "update", generation, targetId: target.id, version: target.version, config: mapped.config },
      count: "updated",
      unsupported,
    };
  }
  return {
    entry: { notionId: o.view.id, name: mapped.config.name, action: "create", generation, targetId: null, version: null, config: mapped.config },
    count: "created",
    unsupported,
  };
}

/** Plans views against refs and the live bundle; never writes. */
export function planViews(o: {
  export: NotionExport;
  bundle: CollectionBundle | null;
  collectionAction: "create" | "update" | "skip";
  refBook: RefBook;
  byName: PropertyTargets;
  refreshViews: boolean;
  newId: () => string;
}): ViewPlan {
  const live = new Map((o.bundle?.views ?? []).map((v) => [v.config.id, v]));
  const counts = emptyCounts();
  const unsupported: UnsupportedItem[] = [];
  const entries: ViewPlanEntry[] = [];
  const defaultView = o.collectionAction === "create" ? o.bundle?.views[0] : undefined;
  const views = o.export.views.filter((view) => {
    const skipped = unsupportedViewType(view);
    if (skipped !== null) unsupported.push(...mapUnsupported([skipped]));
    return skipped === null;
  });
  for (const [i, view] of views.entries()) {
    const planned = planOneView({ ...o, view, index: i, live, defaultView });
    counts[planned.count] += 1;
    unsupported.push(...planned.unsupported);
    entries.push(planned.entry);
  }
  return { counts, unsupported, warnings: [], entries };
}

async function applyView(o: {
  deps: ImportServiceDeps;
  ctx: ServiceCtx;
  collectionId: CollectionId;
  entry: ViewPlanEntry;
  afterViewId: ViewId | null;
  orderChanged: boolean;
  runId: string;
  nextOrdinal: () => number;
}): Promise<ViewId | null> {
  const { deps, ctx, entry } = o;
  if (entry.action === "create") {
    const created = await deps.content.views.create(
      withMutationId(ctx, createMutationId("view", entry.notionId, entry.generation)),
      {
        collectionId: o.collectionId,
        name: entry.config.name,
        type: entry.config.type,
        config: viewConfigInput(entry.config),
        afterViewId: o.afterViewId,
      },
    );
    await putRef(deps.externalRefs, ctx, {
      targetType: "view",
      externalId: entry.notionId,
      targetId: created.view.config.id,
      meta: metaFor({ generation: entry.generation }),
    });
    return created.view.config.id;
  }
  if (entry.targetId === null || entry.version === null) return null;
  const viewId = ViewId.parse(entry.targetId);
  if (entry.action === "update") {
    const config = ViewConfig.parse({ ...entry.config, id: viewId });
    await deps.content.views.update(withMutationId(ctx, updateMutationId(o.runId, o.nextOrdinal())), {
      id: viewId,
      config,
      ifMatch: entry.version,
    });
    if (o.orderChanged) {
      await deps.content.views.move(withMutationId(ctx, updateMutationId(o.runId, o.nextOrdinal())), {
        id: viewId,
        afterViewId: o.afterViewId,
      });
    }
  }
  await putRef(deps.externalRefs, ctx, {
    targetType: "view",
    externalId: entry.notionId,
    targetId: entry.targetId,
    meta: metaFor({ generation: entry.generation }),
  });
  return viewId;
}

/** Creates, refreshes or leaves views alone; returns the report counts. */
export async function applyViews(o: {
  deps: ImportServiceDeps;
  ctx: ServiceCtx;
  collectionId: CollectionId;
  plan: ViewPlan;
  runId: string;
  nextOrdinal: () => number;
}): Promise<ViewPlan> {
  let prevViewId: ViewId | null = null;
  const orderChanged = o.plan.entries.filter((e) => e.action === "update").length > 1;
  for (const entry of o.plan.entries) {
    const nextId = await applyView({
      deps: o.deps,
      ctx: o.ctx,
      collectionId: o.collectionId,
      entry,
      afterViewId: prevViewId,
      orderChanged,
      runId: o.runId,
      nextOrdinal: o.nextOrdinal,
    });
    if (nextId !== null) prevViewId = nextId;
  }
  return o.plan;
}
