// View write actions: optimistic, queued whole-document writes with rollback, plus create/move/duplicate/delete.
import {
  type CollectionId,
  type Property,
  ViewConfig,
  type ViewConfigInput,
  type ViewConfigParsed,
  type ViewId,
  type ViewType,
  parseViewConfig,
  serializeViewConfig,
} from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { type Ctx, type DatabaseActions, noPending, withPending } from "./actions.ts";
import { byPosition, omit, upsertProperty } from "./events.ts";
import { defaultVisible, layoutDefaults } from "./viewDefaults.ts";
import { moveView } from "./viewMove.ts";
import { createWriteQueue } from "./write-queue.ts";

function freeName(base: string, properties: readonly Property[]): string {
  const taken = new Set(properties.map((p) => p.def.name));
  let name = base;
  for (let i = 1; taken.has(name); i += 1) name = `${base} ${i}`;
  return name;
}

/** A new view shows its layout's default properties and gets the grouping or date its layout needs. */
async function newViewConfig(c: Ctx, id: CollectionId, input: { type: ViewType; config?: ViewConfigInput }): Promise<ViewConfigInput | undefined> {
  // A linked view can be made before the database was ever loaded; a failed read leaves the server's default.
  let properties = c.get().properties[id] ?? (await c.deps.api.fetchBundle(c.scope(), id).then((b) => [...b.properties].sort(byPosition), () => undefined));
  if (properties === undefined) return input.config;
  if (input.type === "board" && input.config?.group === undefined && !properties.some((p) => p.def.type === "status" || p.def.type === "select")) {
    // Notion: a new board with nothing to group by gets a Status property. A failure leaves the setup screen.
    const status = await c.deps.api.createProperty(c.write(), id, { name: freeName("Status", properties), type: "status" }).then(
      ({ property }) => property,
      () => undefined,
    );
    if (status !== undefined) {
      c.update((s) => upsertProperty(s, status));
      properties = [...properties, status];
    }
  }
  return { ...layoutDefaults(input.type, properties), ...input.config, visible: input.config?.visible ?? defaultVisible(input.type, properties) };
}

function rollbackView(c: Ctx, id: ViewId, error: unknown): void {
  const before = c.snapshots.get(`view:${id}`);
  if (before === undefined || !("config" in before)) return;
  c.snapshots.delete(`view:${id}`);
  c.update((s) => {
    const cur = s.views[id];
    return cur === undefined ? s : { ...s, views: { ...s.views, [id]: { ...cur, config: before.config } } };
  });
  c.fail("Saving the view", error);
  if (error instanceof ApiError && error.code === "STALE_VERSION") c.run([{ type: "bundle", collectionId: before.collectionId }]);
}

interface ViewSend {
  doc: ViewConfig;
  chained: number | undefined;
  /** Set when the page is going away: the request must outlive it. */
  hidden?: { overtaking: boolean };
}

async function sendView(c: Ctx, id: ViewId, send: ViewSend): Promise<number> {
  const w = c.write();
  const cmid = w.clientMutationId;
  c.update((s) => withPending(s, cmid, { kind: "database.putView", before: { t: "none" } }));
  try {
    const input = { config: send.doc, ifMatch: send.chained ?? c.get().views[id]?.version ?? 0 };
    const keepalive = send.hidden === undefined ? undefined : c.deps.api.putViewKeepalive;
    const { view } = await (keepalive === undefined
      ? c.deps.api.putView(w, id, input)
      : keepalive(w, id, send.hidden?.overtaking === true ? { config: send.doc } : input));
    c.update((s) => {
      const cur = s.views[id];
      return noPending(cur === undefined ? s : { ...s, views: { ...s.views, [id]: { ...cur, version: view.version } } }, cmid);
    });
    return view.version;
  } catch (error) {
    c.update((s) => noPending(s, cmid));
    throw error;
  }
}

const watched = new WeakSet<Ctx>();

/** A reload or tab close inside the debounce window must not lose the change: send what is queued. */
function flushOnHide(c: Ctx): void {
  if (watched.has(c) || typeof window === "undefined") return;
  watched.add(c);
  const hide = (unloading: boolean): void => {
    c.viewQueues.forEach((queue, id) => {
      // Offline a direct request is lost; the normal send reports that.
      if (navigator.onLine === false) void queue.flush().catch(() => undefined);
      else queue.hide(unloading, (doc, chained, overtaking) => sendView(c, id, { doc, chained, hidden: { overtaking } }));
    });
  };
  window.addEventListener("pagehide", () => hide(true));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hide(false);
  });
}

export function updateView(c: Ctx, id: ViewId, change: (v: ViewConfigParsed) => ViewConfigParsed): void {
  const view = c.get().views[id];
  if (view === undefined) return;
  const out = ViewConfig.safeParse(serializeViewConfig(change(parseViewConfig(view.config))));
  if (!out.success) return c.fail("Saving the view", new Error("invalid view configuration"));
  const widthsOnly = JSON.stringify({ ...out.data, widths: 0 }) === JSON.stringify({ ...view.config, widths: 0 });
  if (!c.snapshots.has(`view:${id}`)) c.snapshots.set(`view:${id}`, view);
  c.update((s) => ({ ...s, views: { ...s.views, [id]: { ...view, config: out.data, version: s.views[id]?.version ?? view.version } } }));
  // A column width is not a query change: pinned new rows stay.
  const local = c.get().local[id];
  if (!widthsOnly && local !== undefined) c.update((s) => ({ ...s, local: { ...s.local, [id]: { ...local, pinned: [] } } }));
  const found = c.viewQueues.get(id);
  const queue = found ?? createWriteQueue<ViewConfig>({ debounceMs: 300, send: (doc, chained) => sendView(c, id, { doc, chained }) });
  c.viewQueues.set(id, queue);
  flushOnHide(c);
  queue.write(out.data, { debounceMs: widthsOnly ? 500 : 300 }).then(
    () => void c.snapshots.delete(`view:${id}`),
    (error: unknown) => rollbackView(c, id, error),
  );
}

export function otherViewActions(c: Ctx): Pick<DatabaseActions, "createView" | "moveView" | "duplicateView" | "deleteView"> {
  return {
    async createView(id, input) {
      const hostPageId = input.hostPageId ?? null;
      const config = await newViewConfig(c, id, input);
      // The server puts a view with no anchor first; a new tab belongs after the last one.
      const last = Object.values(c.get().views)
        .filter((v) => v.collectionId === id && v.hostPageId === hostPageId)
        .sort(byPosition)
        .at(-1);
      const body = { ...input, ...(config === undefined ? {} : { config }), ...(last === undefined ? {} : { afterViewId: last.config.id }) };
      const { view } = await c.deps.api.createView(c.write(), id, body).catch((error: unknown) => {
        c.fail("Creating the view", error);
        throw error;
      });
      c.update((s) => ({ ...s, views: { ...s.views, [view.config.id]: view } }));
      return view.config.id;
    },
    moveView: (id, after) => moveView(c, id, after),
    async duplicateView(id) {
      try {
        // A pending debounced edit (e.g. a rename) must reach the server first, or the copy gets the old config.
        await c.viewQueues.get(id)?.flush().catch(() => undefined);
        const { view } = await c.deps.api.duplicateView(c.write(), id);
        c.update((s) => ({ ...s, views: { ...s.views, [view.config.id]: view } }));
        return view.config.id;
      } catch (error: unknown) {
        c.fail("Duplicating the view", error);
        return null;
      }
    },
    deleteView(id) {
      const view = c.get().views[id];
      if (view === undefined) return;
      c.update((s) => ({ ...s, views: omit(s.views, new Set([id])) }));
      c.deps.api.deleteView(c.write(), id).catch((error: unknown) => {
        c.update((s) => ({ ...s, views: { ...s.views, [id]: view } }));
        c.fail("Deleting the view", error);
      });
    },
  };
}
