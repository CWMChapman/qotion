import {
  DocBlock,
  PageCover,
  PageTemplate,
  PropertyDef,
  RowId,
  ViewConfig,
  checkDocLimits,
  validatePropertyValue,
  type PageTemplateBlock,
  type PageTemplateLayout,
  type PropertyId,
} from "@tn/core/contracts";
import { addDays, getValue, isEmptyValue, relatedOf, rollupFunctionsFor, schemaOf, textFromValue } from "@tn/core/domain";
import { describe, expect, it } from "vitest";
import { hasFormulaCycle } from "../properties/formula-graph.ts";
import { DUPLICATE_MAX_PAGES } from "../pages/duplicate-helpers.ts";
import { buildTemplate, type BuiltDatabase, type BuiltPage } from "./build.ts";
import { PAGE_TEMPLATES } from "./catalog/index.ts";
import { FOOTERS, drawView, previewContext, previewTemplate, queryRowsOf } from "./preview.ts";
import type { TemplateSpec } from "./spec.ts";

const TODAY = "2027-03-31";

function counterIds(): () => string {
  let next = 1;
  return () => `00000000-0000-4000-8000-${(next++).toString(16).padStart(12, "0")}`;
}

const build = (spec: TemplateSpec, today = TODAY): BuiltPage => buildTemplate(spec.page, { newId: counterIds(), today });
const pagesOf = (page: BuiltPage): BuiltPage[] => [page, ...page.children.flatMap(pagesOf)];
const databasesOf = (page: BuiltPage): BuiltDatabase[] => pagesOf(page).flatMap((p) => [...p.databases]);
const defsOf = (db: BuiltDatabase): PropertyDef[] => db.properties.map(({ def }) => def);

function mintedIds(page: BuiltPage): string[] {
  const options = (def: PropertyDef) => ("options" in def.config ? def.config.options.map((option) => option.id) : []);
  const databases = databasesOf(page).flatMap((db) => [
    db.id,
    ...defsOf(db).flatMap((def) => [def.id, ...options(def)]),
    ...db.views.map(({ config }) => config.id),
    ...db.rows.flatMap((row) => [row.id, ...row.blocks.map((block) => block.id)]),
  ]);
  return [...pagesOf(page).flatMap((p) => [p.id, ...p.blocks.map((block) => block.id)]), ...databases];
}

const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Rollups that read a formula which itself reads a rollup: the server computes those as empty. */
function chainedRollups(databases: readonly BuiltDatabase[]): string[] {
  const all = databases.flatMap(defsOf);
  const readsRollup = (id: PropertyId): boolean => {
    const def = all.find((d) => d.id === id);
    if (def?.type === "rollup") return true;
    return def?.type === "formula" && all.some((d) => def.config.expression.includes(d.id) && readsRollup(d.id));
  };
  return all.flatMap((def) => (def.type === "rollup" && readsRollup(def.config.targetPropertyId) ? [def.name] : []));
}

/** A calendar counts as empty when its opening month is. */
function isEmptyLayout(layout: PageTemplateLayout, today: string): boolean {
  if (layout.type === "calendar") return !layout.events.some((event) => event.date.startsWith(today.slice(0, 7)));
  if (layout.type === "table" || layout.type === "list") return layout.rows.length === 0;
  if (layout.type === "board") return layout.columns.every((column) => column.cards.length === 0);
  return layout.type === "unknown";
}

it("has unique permanent ids", () => {
  const ids = PAGE_TEMPLATES.map((spec) => spec.id);
  expect(new Set(ids).size).toBe(ids.length);
  // Released ids: a client may still ask for one, so never rename or drop them. New ones need no line here.
  expect(ids).toEqual(expect.arrayContaining(["project-tracker", "content-calendar", "habit-tracker", "budget-envelopes", "notes-hub"]));
});

describe.each(PAGE_TEMPLATES.map((spec) => [spec.id, spec] as const))("%s", (_id, spec) => {
  const page = build(spec);
  const databases = databasesOf(page);

  it("builds shapes the strict contracts accept, unchanged", () => {
    for (const p of pagesOf(page)) {
      expect(p.blocks.map((block) => DocBlock.parse(block))).toEqual(p.blocks);
      expect(checkDocLimits(p.blocks)).toEqual(checkDocLimits([]));
    }
    expect(PageCover.parse(page.cover)).toEqual(page.cover);
    for (const db of databases) {
      expect(defsOf(db).map((def) => PropertyDef.parse(def))).toEqual(defsOf(db));
      expect(db.views.map(({ config }) => ViewConfig.parse(config))).toEqual(db.views.map(({ config }) => config));
    }
  });

  it("mints every id once and points only inside the copy", () => {
    const ids = mintedIds(page);
    expect(new Set(ids).size).toBe(ids.length);
    const named = new Set(JSON.stringify(page).match(UUIDS));
    expect([...named].filter((id) => !ids.includes(id))).toEqual([]);
  });

  it("shares no id with a second copy", () => {
    let next = 1;
    const newId = () => `10000000-0000-4000-8000-${(next++).toString(16).padStart(12, "0")}`;
    const other = new Set(mintedIds(buildTemplate(spec.page, { newId, today: TODAY })));
    expect(mintedIds(page).filter((id) => other.has(id))).toEqual([]);
  });

  it("stays small enough to duplicate", () => {
    expect(pagesOf(page).length + databases.reduce((n, db) => n + 1 + db.rows.length, 0)).toBeLessThan(DUPLICATE_MAX_PAGES);
  });

  it("holds valid row values, with one title property that equals the page title", () => {
    for (const db of databases) {
      const titles = defsOf(db).filter((def) => def.type === "title");
      expect(titles).toHaveLength(1);
      for (const row of db.rows) {
        for (const [id, value] of Object.entries(row.properties)) {
          const def = defsOf(db).find((d) => d.id === id);
          expect(def && validatePropertyValue(def, value), `${row.title}: ${def?.name}`).toMatchObject({ ok: true });
        }
        expect(titles.map((def) => textFromValue(row.properties[def.id]))).toEqual([row.title]);
      }
    }
  });

  it("has mutual relation pairs whose links mirror each other", () => {
    for (const db of databases) {
      for (const def of defsOf(db)) {
        if (def.type !== "relation") continue;
        const target = databases.find((other) => other.id === def.config.targetCollectionId);
        const back = target?.properties.find((prop) => prop.def.id === def.config.pair?.propertyId)?.def;
        expect(back?.type === "relation" && back.config).toMatchObject({ targetCollectionId: db.id, pair: { propertyId: def.id } });
        for (const row of db.rows) {
          const linked = relatedOf(row.properties[def.id]);
          expect(linked.length).toBeLessThanOrEqual(def.config.limit === "one" ? 1 : 100);
          const mirrored = linked.map((id) => relatedOf(back && target?.rows.find((other) => other.id === id)?.properties[back.id]));
          expect(mirrored.every((ids) => ids.includes(RowId.parse(row.id)))).toBe(true);
        }
      }
    }
  });

  it("computes every formula and rollup of the sample rows", () => {
    const all = databases.flatMap(defsOf);
    for (const def of all) {
      if (def.type !== "rollup") continue;
      const target = all.find((d) => d.id === def.config.targetPropertyId);
      expect(target && rollupFunctionsFor(target.type)).toContain(def.config.function);
    }
    for (const db of databases) {
      expect(hasFormulaCycle(defsOf(db))).toBe(false);
      const schema = schemaOf(defsOf(db));
      for (const def of defsOf(db).filter(({ type }) => type === "formula" || type === "rollup")) {
        for (const row of queryRowsOf(db, databases)) expect(isEmptyValue(def, getValue(row, def.id, schema)), `${db.title}: ${def.name}`).toBe(false);
      }
    }
    expect(chainedRollups(databases)).toEqual([]);
  });

  it("uses only footers the preview can draw", () => {
    const kinds = databases.flatMap((db) => db.views.flatMap(({ config }) => Object.values(config.calculations ?? {})));
    expect(kinds.filter((kind) => FOOTERS[kind] === undefined)).toEqual([]);
  });

  it("shows something in every view on every day of a year, and in the month of each calendar", () => {
    const emptyViews = (today: string): string[] => {
      const built = build(spec, today);
      const ctx = previewContext(built, { now: new Date(`${today}T12:00:00.000Z`), zone: "UTC" });
      return databasesOf(built).flatMap((db) =>
        db.views
          .filter(({ config }) => isEmptyLayout(drawView(db, config, { env: { ctx, databases: built.databases }, today }), today))
          .map(({ config }) => `${db.title}: ${config.name} on ${today}`));
    };
    const year = Array.from({ length: 365 }, (_, offset) => addDays("2027-01-01", offset));
    expect(year.flatMap(emptyViews)).toEqual([]);
  });

  it("previews every block, and the reader keeps all of it", () => {
    const preview = previewTemplate(page, { now: new Date(`${TODAY}T12:00:00.000Z`), zone: "UTC", today: TODAY });
    expect(preview).toHaveLength(page.blocks.length);
    const item: PageTemplate = { id: spec.id, version: spec.version, description: spec.description, category: spec.category, title: page.title, icon: page.icon, cover: page.cover, preview };
    // The reader turns what it cannot read into `unknown` or null, so equality is the check.
    expect(PageTemplate.parse(item)).toEqual(item);
    const unknown = (block: PageTemplateBlock) => block.kind === "unknown" || (block.kind === "database" && block.layout.type === "unknown");
    expect(preview.filter(unknown)).toEqual([]);
    expect(JSON.stringify(item).length).toBeLessThan(20_000);
  });
});
