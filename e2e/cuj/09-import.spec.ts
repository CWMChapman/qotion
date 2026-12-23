import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

interface ImportResponse {
  report: { rows: { created: number } };
  collectionPageId: string | null;
}

interface RowJson {
  id: string;
  title: string;
  createdAt: string;
  props: Record<string, unknown>;
}

interface RowsPageJson {
  rows: RowJson[];
  nextCursor: string | null;
}

interface OptionJson {
  id: string;
  name: string;
}

interface PropDefJson {
  id: string;
  type: string;
  config?: { options?: OptionJson[] };
}

interface GroupConfigJson {
  propertyId: string;
  hideEmpty: boolean;
  sort: "ascending" | "descending";
}

interface BundleJson {
  properties: { def: PropDefJson }[];
  views: { config: { name: string; group?: GroupConfigJson } }[];
}

interface GroupLine {
  label: string;
  count: number;
}

const VIEW_TABS = [
  "Default view",
  "Calendar",
  "Pipeline",
  "Next 7 Days",
  "By Category",
  "Volunteer Queue",
  "Wrap-up",
  "Suggestion Box",
];
const TOTAL_ROWS = 111;
const GROUP_VIEW = "By Category";
const EMPTY_GROUP_LABEL = "No Channel";
const ROW_TITLE = "Spring seed swap in the courtyard";
const ROW_BODY_MARK = "Running order";

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

function authHeaders(who: SignedIn): Record<string, string> {
  return { "X-TN-Account": String(who.accountIndex), "X-TN-User": who.userId };
}

/** Runs the test-only fixture import into the signed-in owner's workspace. */
async function runImport(page: Page, who: SignedIn): Promise<ImportResponse> {
  const res = await page.request.post("/api/test/import", {
    headers: { Origin: baseOrigin(), ...authHeaders(who) },
    data: { workspaceSlug: who.slug },
  });
  expect(res.status()).toBe(200);
  return (await res.json()) as ImportResponse;
}

/** Reads every row of the collection through the REST cursor pages. */
async function fetchAllRows(page: Page, who: SignedIn, collectionId: string): Promise<RowJson[]> {
  const out: RowJson[] = [];
  let cursor: string | null = null;
  for (;;) {
    const qs = cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`;
    const res = await page.request.get(`/api/v1/workspaces/${who.workspaceId}/collections/${collectionId}/rows${qs}`, {
      headers: authHeaders(who),
    });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as RowsPageJson;
    out.push(...body.rows);
    if (body.nextCursor === null || body.rows.length === 0) return out;
    cursor = body.nextCursor;
  }
}

async function fetchBundle(page: Page, who: SignedIn, collectionId: string): Promise<BundleJson> {
  const res = await page.request.get(`/api/v1/workspaces/${who.workspaceId}/collections/${collectionId}`, {
    headers: authHeaders(who),
  });
  expect(res.status()).toBe(200);
  return (await res.json()) as BundleJson;
}

/**
 * Expected groups for a select group config, in the order the table shows them: options in declared
 * order (reversed when descending), then the empty group first when it has rows. `hideEmpty` drops
 * groups with no rows. Mirrors the domain `groupRows` rules; the spec keeps its own copy because the
 * e2e tree cannot import `@tn/core` (no workspace dependency at the root).
 */
function expectedGroups(rows: RowJson[], group: GroupConfigJson, defs: PropDefJson[]): GroupLine[] {
  const def = defs.find((d) => d.id === group.propertyId);
  if (def?.type !== "select") throw new Error(`group property ${group.propertyId} is not a select`);
  const options = def.config?.options ?? [];
  const ordered = group.sort === "descending" ? [...options].reverse() : options;
  const counts = new Map<string, number>();
  let none = 0;
  for (const row of rows) {
    const value = row.props[group.propertyId];
    if (typeof value === "string" && ordered.some((o) => o.id === value)) counts.set(value, (counts.get(value) ?? 0) + 1);
    else none += 1;
  }
  const lines: GroupLine[] = ordered.map((o) => ({ label: o.name, count: counts.get(o.id) ?? 0 }));
  const withEmpty = none > 0 ? [{ label: EMPTY_GROUP_LABEL, count: none }, ...lines] : lines;
  return group.hideEmpty ? withEmpty.filter((g) => g.count > 0) : withEmpty;
}

async function expectedChannelGroups(input: {
  page: Page;
  who: SignedIn;
  collectionId: string;
  rows: RowJson[];
}): Promise<GroupLine[]> {
  const { page, who, collectionId, rows } = input;
  const bundle = await fetchBundle(page, who, collectionId);
  const view = bundle.views.find((v) => v.config.name === GROUP_VIEW);
  const group = view?.config.group;
  if (group === undefined) throw new Error(`view "${GROUP_VIEW}" has no group config`);
  return expectedGroups(rows, group, bundle.properties.map((p) => p.def));
}

/**
 * Names of every view in the view bar: the tabs that fit, plus the entries of the "N more…" menu when
 * the bar overflows (the fit depends on the measured width, so both places are read).
 */
async function viewTabNames(page: Page): Promise<string[]> {
  const shown = (await page.getByRole("tab").allTextContents()).map((t) => t.trim());
  const more = page.getByRole("button", { name: /more…$/ });
  if ((await more.count()) === 0) return shown;
  await more.click();
  const hidden = (await page.getByRole("menuitem").allTextContents()).map((t) => t.trim());
  await page.keyboard.press("Escape");
  // "N more…" lists every view, shown ones included (PAR-DB-MORELIST), so it alone is the full list.
  return hidden;
}

/** Selects a view from the view bar, or from the "N more…" menu when its tab is folded away. */
async function selectView(page: Page, name: string): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  if ((await tab.count()) > 0) {
    await tab.click();
    return;
  }
  await page.getByRole("button", { name: /more…$/ }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

function findRowId(rows: RowJson[], title: string): string {
  const match = rows.find((r) => r.title === title);
  if (match === undefined) throw new Error(`no row titled "${title}"`);
  return match.id;
}

test.describe("CUJ-9 fixture import, re-run", () => {
  test.describe.configure({ timeout: 120_000 });

  test("owner imports the Notion fixture: 111 rows, 8 views, By Category groups, re-run creates nothing", async ({
    page,
    context,
  }) => {
    const owner = await signIn(context, { email: uniqueEmail("cuj09-a"), name: "Importer" });

    const first = await runImport(page, owner);
    expect(first.report.rows.created).toBe(TOTAL_ROWS);
    const collectionId = first.collectionPageId;
    if (collectionId === null) throw new Error("import returned no collection page id");

    const rows = await fetchAllRows(page, owner, collectionId);
    expect(rows).toHaveLength(TOTAL_ROWS);

    await page.goto(`/u/${owner.accountIndex}/w/${owner.slug}/p/${collectionId}`);
    await expect(page.getByRole("tab").first()).toBeVisible();
    expect((await viewTabNames(page)).sort()).toEqual([...VIEW_TABS].sort());

    await selectView(page, GROUP_VIEW);
    const expected = await expectedChannelGroups({ page, who: owner, collectionId, rows });
    const heads = page.locator(".t-group-head");
    await expect(heads).toHaveCount(expected.length);
    for (const [i, group] of expected.entries()) {
      await expect(heads.nth(i)).toContainText(group.label);
      await expect(heads.nth(i).locator(".t-group-count")).toHaveText(String(group.count));
    }

    const rowId = findRowId(rows, ROW_TITLE);
    // A row is a page: its body lives on the row's own page, not in the peek side panel.
    await page.goto(`/u/${owner.accountIndex}/w/${owner.slug}/p/${rowId}`);
    await expect(page.getByText(ROW_BODY_MARK, { exact: true })).toBeVisible();

    const second = await runImport(page, owner);
    expect(second.report.rows.created).toBe(0);
    expect(await fetchAllRows(page, owner, collectionId)).toHaveLength(TOTAL_ROWS);
  });
});
