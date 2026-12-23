// Database templates (22.7): the list per database, its writes, the default a new row uses, and the template's own
// row (kept in `rows` so its page can edit values, but in no view).
import { type CollectionId, type ListTemplatesResponse, type PageId, RowId, type TemplateSummary, type View, type ViewId } from "@tn/core/contracts";
import { type Ctx, noPending, withPending } from "./actions.ts";
import { type DbState, byPosition, omit, removeRows, setRows } from "./events-state.ts";
import type { DbRef } from "./selectors.ts";
import type { TemplatesApi, TemplateMutationKind } from "./templatesApi.ts";

export type DefaultScope = "view" | "all";

/** The view's choice (`null` = Empty), else the database's; an id that no longer resolves is ignored. */
export function resolveDefaultTemplate(viewDefault: PageId | null | undefined, list: ListTemplatesResponse): PageId | undefined {
  const known = (id: PageId | null | undefined): id is PageId => list.templates.some((t) => t.id === id);
  if (viewDefault === null) return undefined;
  if (known(viewDefault)) return viewDefault;
  return known(list.defaultTemplateId) ? list.defaultTemplateId : undefined;
}

const putList = (s: DbState, id: CollectionId, list: ListTemplatesResponse): DbState => ({ ...s, templates: { ...s.templates, [id]: list } });

function editList(s: DbState, id: CollectionId, edit: (l: ListTemplatesResponse) => ListTemplatesResponse): DbState {
  const list = s.templates[id];
  return list === undefined ? s : putList(s, id, edit(list));
}

const withTemplate = (t: TemplateSummary) => (l: ListTemplatesResponse): ListTemplatesResponse => ({
  ...l,
  templates: [...l.templates.filter((x) => x.id !== t.id), t].sort(byPosition),
});

/** Read the list again. A failed read (offline, no access) keeps what is cached. */
export async function loadTemplates(c: Ctx, id: CollectionId): Promise<ListTemplatesResponse | undefined> {
  const api = c.deps.api.templates;
  if (api === undefined) return undefined;
  const epoch = c.epoch();
  try {
    const list = await api.list(c.scope(), id);
    if (c.epoch() === epoch) c.update((s) => putList(s, id, list));
  } catch {
    // The menu shows the cached list.
  }
  return c.epoch() === epoch ? c.get().templates[id] : undefined;
}

/**
 * The template a new row of this view starts from. `requested`: a template, `null` for Empty, absent for the
 * default. Synchronous when nothing has to be read.
 */
export function templateFor(c: Ctx, ref: DbRef, requested: PageId | null | undefined): PageId | undefined | Promise<PageId | undefined> {
  if (requested !== undefined) return requested ?? undefined;
  const viewDefault = c.get().views[ref.viewId]?.config.defaultTemplateId;
  if (viewDefault === null || c.deps.api.templates === undefined) return undefined;
  const list = c.get().templates[ref.collectionId];
  if (list !== undefined) return resolveDefaultTemplate(viewDefault, list);
  return loadTemplates(c, ref.collectionId).then((l) => (l === undefined ? undefined : resolveDefaultTemplate(viewDefault, l)));
}

/** One write: pending while it is on the wire (its echo then needs no refetch), reported when it fails. */
async function write<T>(
  c: Ctx,
  spec: { what: string; kind: TemplateMutationKind; send: (api: TemplatesApi, w: ReturnType<Ctx["write"]>) => Promise<T>; done: (s: DbState, result: T) => DbState; undo?: (s: DbState) => DbState },
): Promise<T | null> {
  const api = c.deps.api.templates;
  if (api === undefined) return null;
  const epoch = c.epoch();
  const w = c.write();
  const cmid = w.clientMutationId;
  c.update((s) => withPending(s, cmid, { kind: spec.kind, before: { t: "none" } }));
  try {
    const result = await spec.send(api, w);
    if (c.epoch() !== epoch) return null;
    c.update((s) => noPending(spec.done(s, result), cmid));
    return result;
  } catch (error) {
    if (c.epoch() !== epoch) return null;
    c.update((s) => noPending(spec.undo?.(s) ?? s, cmid));
    c.fail(spec.what, error);
    return null;
  }
}

export async function createTemplate(c: Ctx, id: CollectionId): Promise<PageId | null> {
  const made = await write(c, {
    what: "Creating the template",
    kind: "database.createTemplate",
    send: (api, w) => api.create(w, id),
    done: (s, t) => editList(s, id, withTemplate(t)),
  });
  return made?.id ?? null;
}

export async function duplicateTemplate(c: Ctx, id: CollectionId, templateId: PageId): Promise<void> {
  await write(c, {
    what: "Duplicating the template",
    kind: "database.duplicateTemplate",
    send: (api, w) => api.duplicate(w, id, templateId),
    done: (s, t) => editList(s, id, withTemplate(t)),
  });
}

export async function deleteTemplate(c: Ctx, id: CollectionId, templateId: PageId): Promise<void> {
  const before = c.get().templates[id];
  const gone = before?.templates.find((t) => t.id === templateId);
  c.update((s) =>
    editList(s, id, (l) => ({
      templates: l.templates.filter((t) => t.id !== templateId),
      defaultTemplateId: l.defaultTemplateId === templateId ? null : l.defaultTemplateId,
    })),
  );
  await write(c, {
    what: "Deleting the template",
    kind: "database.deleteTemplate",
    send: (api, w) => api.remove(w, id, templateId),
    done: (s) => {
      const rowId = RowId.parse(templateId);
      return { ...removeRows(s, new Set([rowId])), templateRows: omit(s.templateRows, new Set([rowId])) };
    },
    undo: (s) =>
      gone === undefined
        ? s
        : editList(s, id, (l) => ({ ...withTemplate(gone)(l), defaultTemplateId: before?.defaultTemplateId === templateId ? templateId : l.defaultTemplateId })),
  });
}

export async function moveTemplate(c: Ctx, id: CollectionId, { templateId, index }: { templateId: PageId; index: number }): Promise<void> {
  const before = c.get().templates[id];
  const moved = before?.templates.find((t) => t.id === templateId);
  if (before === undefined || moved === undefined) return;
  const rest = before.templates.filter((t) => t !== moved);
  const at = Math.max(0, Math.min(index, rest.length));
  const next = [...rest.slice(0, at), moved, ...rest.slice(at)];
  if (next.every((t, i) => t === before.templates[i])) return;
  c.update((s) => editList(s, id, (l) => ({ ...l, templates: next })));
  await write(c, {
    what: "Moving the template",
    kind: "database.moveTemplate",
    send: (api, w) => api.move(w, id, { templateId, afterTemplateId: next[at - 1]?.id ?? null }),
    done: (s, list) => putList(s, id, list),
    undo: (s) => putList(s, id, before),
  });
}

/** Set one view's own choice; `undefined` removes it (the view then follows the database). */
function withViewChoice(view: View, choice: PageId | null | undefined): View {
  const config = { ...view.config };
  if (choice === undefined) delete config.defaultTemplateId;
  else config.defaultTemplateId = choice;
  return { ...view, config };
}

function chooseInViews(s: DbState, choices: ReadonlyMap<ViewId, PageId | null | undefined>): DbState {
  const changed = [...choices].flatMap(([viewId, choice]) => {
    const view = s.views[viewId];
    return view === undefined ? [] : [[viewId, withViewChoice(view, choice)] as const];
  });
  return { ...s, views: { ...s.views, ...Object.fromEntries(changed) } };
}

export async function setDefaultTemplate(c: Ctx, ref: DbRef, input: { templateId: PageId | null; scope: DefaultScope }): Promise<void> {
  const { collectionId: id, viewId } = ref;
  const { templateId, scope } = input;
  const before = c.get();
  // "For all views" covers the database's own views; a linked view keeps its own choice (server rule).
  const touched = Object.values(before.views).filter((v) => (scope === "view" ? v.config.id === viewId : v.collectionId === id && v.hostPageId === null));
  const old = new Map(touched.map((v) => [v.config.id, v.config.defaultTemplateId]));
  const next = new Map(touched.map((v) => [v.config.id, scope === "view" ? templateId : undefined]));
  const oldDefault = before.templates[id]?.defaultTemplateId ?? null;
  c.update((s) => chooseInViews(scope === "all" ? editList(s, id, (l) => ({ ...l, defaultTemplateId: templateId })) : s, next));
  const saved = await write(c, {
    what: "Setting the default template",
    kind: "database.setDefaultTemplate",
    send: (api, w) => api.setDefault(w, id, { templateId, scope, ...(scope === "view" ? { viewId } : {}) }),
    done: (s, list) => putList(s, id, list),
    undo: (s) => chooseInViews(scope === "all" ? editList(s, id, (l) => ({ ...l, defaultTemplateId: oldDefault })) : s, old),
  });
  // The server bumps the changed views' versions without a view event.
  if (saved !== null && scope === "all") c.run([{ type: "bundle", collectionId: id }]);
}

async function readTemplateRows(c: Ctx, id: CollectionId, ids: RowId[]): Promise<void> {
  const epoch = c.epoch();
  try {
    const rows = await c.deps.api.fetchRows(c.scope(), id, ids);
    if (c.epoch() !== epoch) return;
    const missing = new Set<string>(ids.filter((r) => !rows.some((x) => x.id === r)));
    c.update((s) => removeRows(setRows(s, { id, rows }), missing));
  } catch (error) {
    if (c.epoch() === epoch) c.fail("Loading the template", error);
  }
}

/** A template's page edits its values like a row's; marking it first keeps it out of every view. */
export async function showTemplateRow(c: Ctx, rowId: RowId, id: CollectionId): Promise<void> {
  c.update((s) => ({ ...s, templateRows: { ...s.templateRows, [rowId]: id } }));
  await readTemplateRows(c, id, [rowId]);
}

/** Someone else changed this database's templates. */
export async function refreshTemplates(c: Ctx, id: CollectionId): Promise<void> {
  const shown = Object.entries(c.get().templateRows).flatMap(([rowId, of]) => (of === id ? [RowId.parse(rowId)] : []));
  await Promise.all([c.get().templates[id] === undefined ? null : loadTemplates(c, id), shown.length === 0 ? null : readTemplateRows(c, id, shown)]);
}
