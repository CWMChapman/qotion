import { CollectionId, OptionId, PageId, PropertyId } from "@tn/core/contracts";
import type { DatabaseSpec, PageSpec } from "./spec.ts";

export type PropertyIds = { id: PropertyId; options: ReadonlyMap<string, OptionId> };
export type DatabaseIds = { id: CollectionId; properties: ReadonlyMap<string, PropertyIds>; rowIds: readonly PageId[]; rowsByKey: ReadonlyMap<string, PageId> };
/** Every id of one copy, minted before anything is built: relations and views point forward. */
export type TemplateIds = ReadonlyMap<string, DatabaseIds>;

/** A spec that names something it does not have: a bug in the catalog, caught by its tests. */
export function known<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`page template: unknown ${what}`);
  return value;
}

function databaseIds(spec: DatabaseSpec, newId: () => string): DatabaseIds {
  const properties = spec.properties.map((prop): [string, PropertyIds] => {
    const options = "options" in prop ? prop.options.map(([name]): [string, OptionId] => [name, OptionId.parse(newId())]) : [];
    return [prop.key, { id: PropertyId.parse(newId()), options: new Map(options) }];
  });
  const rows = spec.rows.map((row) => ({ key: row.key, id: PageId.parse(newId()) }));
  return {
    id: CollectionId.parse(newId()),
    properties: new Map(properties),
    rowIds: rows.map((row) => row.id),
    rowsByKey: new Map(rows.flatMap((row) => (row.key === undefined ? [] : [[row.key, row.id] as const]))),
  };
}

const databasesOf = (page: PageSpec): readonly DatabaseSpec[] => [...(page.databases ?? []), ...(page.children ?? []).flatMap(databasesOf)];

export function mintIds(page: PageSpec, newId: () => string): TemplateIds {
  const ids = new Map<string, DatabaseIds>();
  for (const spec of databasesOf(page)) {
    if (ids.has(spec.key)) throw new Error(`page template: two databases with the key ${spec.key}`);
    ids.set(spec.key, databaseIds(spec, newId));
  }
  return ids;
}
