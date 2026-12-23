// Header-menu operations on a property that span the property, the view config and rows. All writes go through the store.
import type { PropertyDef, PropertyId } from "@tn/core/contracts";
import { isComputedPropertyType, parsePropertyDef, parseViewConfig, type QuickFilter } from "@tn/core/contracts";
import { schemaOf } from "@tn/core/domain";
import { randomUuid } from "../../../../common/id/randomUuid.ts";
import { toastStore } from "../../../../common/ui/index.ts";
import { offerUndo } from "../../../../common/undo/index.ts";
import { ROWS_CAP } from "../../api.ts";
import { databaseActions, databaseSelectors, databaseStore, type DbRef } from "../../store.ts";
import { commitFilter, freshRule } from "../toolbar/ruleHelpers.ts";
import { defaultConfig } from "./edits.ts";

const defsOf = (dbRef: DbRef) => databaseSelectors.properties(databaseStore.getState(), dbRef.collectionId);

export const DUPLICATE_NAME_TEXT = "A property with this name already exists";

/** Whether a property other than `selfId` already has this name; case does not count (the server rejects it too). */
export function nameTaken(name: string, defs: ReadonlyArray<{ id: string; name: string }>, selfId?: string): boolean {
  const wanted = name.trim().toLowerCase();
  return defs.some((d) => d.id !== selfId && d.name.trim().toLowerCase() === wanted);
}

/** `base`, or `base <from>`, `base <from+1>`… until no property has the name. */
export function freeName(base: string, defs: ReadonlyArray<{ id: string; name: string }>, from = 1): string {
  let name = base;
  for (let n = from; nameTaken(name, defs); n++) name = `${base.slice(0, 95)} ${n}`;
  return name;
}

/** The view's visible ids with `id` placed `offset` places from `target` (0 = before it, 1 = after it). */
export function placed(visible: readonly PropertyId[], id: PropertyId, at: { target: PropertyId; offset: 0 | 1 }): PropertyId[] {
  const rest = visible.filter((x) => x !== id);
  const index = rest.indexOf(at.target);
  rest.splice(index < 0 ? rest.length : index + at.offset, 0, id);
  return rest;
}

/** Moves column `id` before `before`, or to the end when `before` is undefined. */
export function moveColumn(dbRef: DbRef, id: PropertyId, before: PropertyId | undefined): void {
  databaseActions.updateView(dbRef.viewId, (v) => ({
    ...v,
    visible: before === undefined ? [...v.visible.filter((x) => x !== id), id] : placed(v.visible, id, { target: before, offset: 0 }),
  }));
}

/**
 * Saves the view's shown properties in a new order. Only ids the view already shows count (no showing by accident),
 * each once. The view-settings list pins the title first before calling this.
 */
export function reorderVisible(dbRef: DbRef, ids: readonly PropertyId[]): void {
  databaseActions.updateView(dbRef.viewId, (v) => {
    const shown = new Set(v.visible);
    return { ...v, visible: [...new Set(ids)].filter((id) => shown.has(id)) };
  });
}

export function hideColumn(dbRef: DbRef, id: PropertyId): void {
  databaseActions.updateView(dbRef.viewId, (v) => ({ ...v, visible: v.visible.filter((x) => x !== id) }));
}

export async function insertProperty(dbRef: DbRef, target: PropertyId, offset: 0 | 1): Promise<void> {
  const name = freeName("Text", defsOf(dbRef));
  const id = await databaseActions.createProperty(dbRef.collectionId, { name, type: "text", config: defaultConfig("text") }).catch(() => null);
  if (id !== null) databaseActions.updateView(dbRef.viewId, (v) => ({ ...v, visible: placed(v.visible, id, { target, offset }) }));
}

/**
 * Copies the property's definition and its row values, and shows the copy to the right of the original.
 * Values are copied one write per loaded row: rows past ROWS_CAP are not loaded, so theirs stay empty (a toast says so).
 */
export async function duplicateProperty(dbRef: DbRef, def: PropertyDef): Promise<void> {
  const name = freeName(def.name, defsOf(dbRef), 2);
  const id = await databaseActions.createProperty(dbRef.collectionId, { name, type: def.type, config: def.config }).catch(() => null);
  if (id === null) return;
  databaseActions.updateView(dbRef.viewId, (v) => ({ ...v, visible: placed(v.visible, id, { target: def.id, offset: 1 }) }));
  if (isComputedPropertyType(def.type)) return;
  const state = databaseStore.getState();
  const rowIds = state.rowIdsByCollection[dbRef.collectionId] ?? [];
  // The server truncates a row list only at ROWS_CAP, so a full list means there may be more.
  if (rowIds.length >= ROWS_CAP) toastStore.show({ message: `Values were copied only for the ${rowIds.length} loaded pages.` });
  for (const rowId of rowIds) {
    const value = state.rows[rowId]?.props[def.id];
    if (value !== undefined) databaseActions.patchRow(rowId, { [id]: value });
  }
}

/** Starts a filter on the property: a quick-filter chip for select/status, otherwise a saved rule. */
export function filterBy(dbRef: DbRef, def: PropertyDef): void {
  if (def.type === "select" || def.type === "multi_select" || def.type === "status") {
    const quick: QuickFilter = { id: randomUuid(), propertyId: def.id, operator: def.type === "status" ? "status_is_group" : "enum_is" };
    databaseActions.updateView(dbRef.viewId, (v) => ({ ...v, quickFilters: [...v.quickFilters, quick] }));
    return;
  }
  const parsed = parsePropertyDef(def);
  const rule = freshRule(parsed, schemaOf(defsOf(dbRef).map((d) => parsePropertyDef(d))));
  // Start with a rule that hides as little as possible until the user types a value.
  // Created/edited values are never empty, so their rule starts without a value (filters nothing yet).
  // A formula with a text result starts like a text property.
  const open = rule.operator === "string_is"
    ? { ...rule, operator: "string_contains" as const }
    : isComputedPropertyType(def.type)
      ? rule
      : def.type === "checkbox"
        ? { ...rule, value: { type: "exact" as const, value: true } }
        : { type: "property" as const, propertyId: def.id, operator: "is_not_empty" as const };
  commitFilter(dbRef, (root) => ({ ...root, filters: [...root.filters, open] }));
}

/**
 * Deletes a property and offers an undo. There is no server restore, so undo adds the property again (a new id)
 * with its config, puts back the loaded rows' values, and re-points the views and formulas that used the old id.
 */
export function deletePropertyWithUndo(dbRef: DbRef, def: PropertyDef): void {
  const { collectionId } = dbRef;
  const state = databaseStore.getState();
  const values = (state.rowIdsByCollection[collectionId] ?? []).flatMap((rowId) => {
    const value = isComputedPropertyType(def.type) ? undefined : state.rows[rowId]?.props[def.id];
    return value === undefined || value === null ? [] : [{ rowId, value }];
  });
  const views = Object.values(state.views)
    .filter((v) => v.collectionId === collectionId && JSON.stringify(v.config).includes(def.id))
    .map((v) => ({ id: v.config.id, config: JSON.stringify(v.config), at: parseViewConfig(v.config).visible.indexOf(def.id) }));
  const formulas = defsOf(dbRef).filter((d) => d.id !== def.id && d.type === "formula" && d.config.expression.includes(def.id));
  const rollups = defsOf(dbRef).flatMap((d) => (d.id !== def.id && d.type === "rollup" && (d.config.relationPropertyId === def.id || d.config.targetPropertyId === def.id) ? [d] : []));
  const deleted = databaseActions.deleteProperty(def.id);

  const restore = async (): Promise<void> => {
    // Cmd/Ctrl+Z can run while the DELETE is in flight: a failed delete leaves the original, so no copy is made.
    if (!(await deleted)) return;
    const name = freeName(def.name, defsOf(dbRef), 2);
    const id = await databaseActions.createProperty(collectionId, { name, type: def.type, config: def.config }).catch(() => null);
    if (id === null) return;
    for (const { rowId, value } of values) databaseActions.patchRow(rowId, { [id]: value });
    for (const formula of formulas) {
      if (formula.type !== "formula") continue;
      const config = { ...formula.config, expression: formula.config.expression.replaceAll(def.id, id) };
      void databaseActions.updateProperty(formula.id, { name: formula.name, type: "formula", config }).catch(() => undefined);
    }
    // Rollups over the deleted property read the recreated one.
    for (const rollup of rollups) {
      const { relationPropertyId, targetPropertyId } = rollup.config;
      const config = { ...rollup.config, relationPropertyId: relationPropertyId === def.id ? id : relationPropertyId, targetPropertyId: targetPropertyId === def.id ? id : targetPropertyId };
      void databaseActions.updateProperty(rollup.id, { name: rollup.name, type: "rollup", config }).catch(() => undefined);
    }
    for (const view of views) {
      databaseActions.updateView(view.id, (current) => {
        // What the view still holds, else what it held before the delete.
        const kept = JSON.stringify(current).includes(def.id) ? current : parseViewConfig(JSON.parse(view.config));
        const visible = current.visible.filter((x) => x !== def.id && x !== id);
        if (view.at >= 0) visible.splice(view.at, 0, def.id);
        return parseViewConfig(JSON.parse(JSON.stringify({ ...kept, visible }).replaceAll(def.id, id)));
      });
    }
  };
  offerUndo({ pageId: collectionId, message: "Property deleted", settled: deleted, run: restore });
}
