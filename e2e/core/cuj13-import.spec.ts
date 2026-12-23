// Core CUJ 13: import the Notion fixture with the real CLI into a fresh workspace and compare counts, options,
// views (Status filters) and bodies with scripts/notion-raw. By Category groups and re-run idempotence: cuj/09.
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { devices, expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const RAW = join(ROOT, "scripts/notion-raw");
const schema = JSON.parse(readFileSync(join(RAW, "schema.json"), "utf8")) as {
  properties: { name: string; type: string; options?: ({ name: string } | string)[] }[];
  views: { name: string; type: string }[];
};
type Raw = Record<string, string | number | null>;
const rawRows = JSON.parse(readFileSync(join(RAW, "rows.json"), "utf8")) as Raw[];
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const published = rawRows.filter((r) => r["Status"] === "Done");
const ideas = rawRows.filter((r) => r["Status"] === "Proposed" || r["Status"] === "On Hold");
const freelance = rawRows.filter(
  (r) => ["Greeter", "Cook", "Greeter + Cook"].includes(text(r["Needs Volunteer"])) && r["Status"] !== "Done",
);

async function cliImport(slug: string, dir?: string): Promise<void> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const envFile = join(ROOT, ".env");
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split("\n")) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m?.[1] !== undefined && m[2] !== undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  env["DATABASE_URL"] = process.env["DATABASE_URL"] ?? "postgres://tn:tn@127.0.0.1:55432/tn_v1_vo4";
  env["APP_URL"] = process.env["BASE_URL"] ?? "http://localhost:4319";
  env["NODE_ENV"] = "development";
  await promisify(execFile)("node", ["src/cli/import-notion.main.ts", "--source", "fixture", "--workspace", slug, ...(dir === undefined ? [] : ["--dir", dir])], {
    cwd: join(ROOT, "apps/server"),
    env,
    timeout: 120_000,
  });
}

interface Prop {
  id: string;
  name: string;
  type: string;
  config?: { options?: { id: string; name: string }[] };
}
interface Row {
  id: string;
  title: string;
  props: Record<string, unknown>;
}

async function getJson<T>(page: Page, u: SignedIn, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1/workspaces/${u.workspaceId}${path}`, {
    headers: { "X-TN-Account": String(u.accountIndex), "X-TN-User": u.userId },
  });
  expect(res.status(), path).toBe(200);
  return (await res.json()) as T;
}

async function selectView(page: Page, name: string): Promise<void> {
  const tab = page.getByRole("tab", { name, exact: true });
  if ((await tab.count()) > 0) await tab.click();
  else {
    await page.getByRole("button", { name: /more…$/ }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
}

type SchemaProp = (typeof schema.properties)[number];

function rawCounts(name: string): Record<string, number> {
  const want: Record<string, number> = {};
  for (const r of rawRows) {
    const v = text(r[name]);
    if (v !== "") want[v] = (want[v] ?? 0) + 1;
  }
  return want;
}

function expectOptions(p: SchemaProp, def: Prop, values: unknown[]): void {
  const names = (def.config?.options ?? []).map((o) => o.name);
  if (p.options !== undefined) {
    expect.soft(names, `${p.name} option order`).toEqual(p.options.map((o) => (typeof o === "string" ? o : o.name)));
  }
  const got: Record<string, number> = {};
  for (const v of values) {
    const name = def.config?.options?.find((o) => o.id === v)?.name;
    if (name !== undefined) got[name] = (got[name] ?? 0) + 1;
  }
  expect.soft(got, `${p.name} counts per option`).toEqual(rawCounts(p.name));
}

const isFilled = (v: unknown): boolean => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);

/** One imported property against the raw Notion rows. */
function expectProperty(p: SchemaProp, def: Prop, rows: Row[]): void {
  const values = rows.map((r) => r.props[def.id]);
  if (p.type === "select" || p.type === "status") {
    expectOptions(p, def, values);
  } else if (p.type === "checkbox") {
    expect.soft(values.filter((v) => v === true).length, p.name).toBe(rawRows.filter((r) => r[p.name] === "__YES__").length);
  } else if (["text", "url", "number", "date"].includes(p.type)) {
    const key = p.type === "date" ? `date:${p.name}:start` : p.name;
    const wantFilled = rawRows.filter((r) => r[key] !== null && r[key] !== undefined && r[key] !== "").length;
    expect.soft(values.filter(isFilled).length, `${p.name} filled cells`).toBe(wantFilled);
  }
}

const bodyRows = (page: Page) => page.locator(".t-row.t-body");
const sorted = (a: string[]) => [...a].sort();

/** What each filtered table view shows on screen. */
async function expectFilteredViews(page: Page): Promise<void> {
  const shows = async (view: string, want: Raw[]): Promise<void> => {
    await selectView(page, view);
    await expect.soft(bodyRows(page), `${view} row count`).toHaveCount(want.length);
    const all = (await bodyRows(page).allInnerTexts()).join("\n").replace(/\s+/g, " ");
    const missing = want.map((r) => text(r["Event"]).trim()).filter((t) => t !== "" && !all.includes(t.replace(/\s+/g, " ")));
    expect.soft(missing, `${view} missing titles`).toEqual([]);
  };
  await shows("Default view", rawRows);
  await shows("Wrap-up", published);
  await shows("Suggestion Box", ideas);
  await shows("Volunteer Queue", freelance);

  const now = new Date();
  const day = (d: Date) => d.toLocaleDateString("en-CA");
  const week = new Date(now.getTime() + 7 * 86_400_000);
  await shows(
    "Next 7 Days",
    rawRows.filter((r) => {
      const start = text(r["date:Event Date:start"]).slice(0, 10);
      return start !== "" && start >= day(now) && start <= day(week);
    }),
  );
}


test.use({ viewport: { width: 1500, height: 6000 } });

async function expectBoardAndCalendar(page: Page): Promise<void> {
  await selectView(page, "Pipeline");
  for (const status of ["Proposed", "Shortlisted", "Drafting", "Checking", "Done", "On Hold"]) {
    const column = page.locator(".b-col").filter({ has: page.locator(".b-head").getByText(status, { exact: true }) });
    await expect
      .soft(column.locator(".b-count"), `Workflow column ${status}`)
      .toHaveText(String(rawRows.filter((r) => r["Status"] === status).length));
  }

  // Calendar: walk to the month with the most dated rows and count its cards.
  await selectView(page, "Calendar");
  const months = new Map<string, number>();
  for (const r of rawRows) {
    const m = text(r["date:Event Date:start"]).slice(0, 7);
    if (m !== "") months.set(m, (months.get(m) ?? 0) + 1);
  }
  const [busiest, count] = [...months].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const [y = 0, m = 0] = busiest.split("-").map(Number);
  const now = new Date();
  const delta = (y - now.getFullYear()) * 12 + (m - 1 - now.getMonth());
  for (let i = 0; i < Math.abs(delta); i += 1) {
    await page.getByRole("button", { name: delta < 0 ? "Previous month" : "Next month" }).click();
  }
  await expect.soft(page.locator(".cal-day:not(.out) .cal-card"), `Calendar ${busiest}`).toHaveCount(count);
}

async function expectBodies(page: Page, base: string, rows: Row[]): Promise<void> {
  // Bodies: every exported body shows on its row page.
  for (const file of readdirSync(join(RAW, "bodies")).filter((f) => f.endsWith(".md"))) {
    const id = file.replace(/\.md$/, "");
    const raw = rawRows.find((r) => r["id"] === id);
    expect.soft(raw, `row for body ${file}`).toBeTruthy();
    const row = rows.find((r) => r.title.trim() === text(raw?.["Event"]).trim());
    if (row === undefined) continue;
    // The last plain-prose line of the markdown: it proves the body arrived whole.
    const probe = readFileSync(join(RAW, "bodies", file), "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^[A-Za-z][A-Za-z0-9 ,.'?:!]{15,}$/.test(l))
      .at(-1);
    await page.goto(`${base}/p/${row.id}`);
    const editor = page.locator(".page-body .bn-editor");
    await expect.soft(editor, `body of ${file}`).toContainText(probe ?? /\S{3,}/, { timeout: 20_000 });
  }
}

test("CUJ 13: CLI fixture import into a fresh workspace matches the Notion export", async ({ page, context }) => {
  test.setTimeout(300_000);
  const owner = await signIn(context, { email: uniqueEmail("core13"), name: "Importer" });
  await cliImport(owner.slug);

  // The imported database is reached the way a user does it: through the sidebar.
  await page.goto(`/u/${owner.accountIndex}/w/${owner.slug}`);
  await page.locator(".sidebar").getByRole("link", { name: "Event Planner", exact: true }).click();
  await expect(page.getByRole("tab").first()).toBeVisible();
  const collectionId = new URL(page.url()).pathname.split("/").at(-1) ?? "";

  const bundle = await getJson<{ properties: { def: Prop }[]; views: { config: { name: string; type: string } }[] }>(
    page,
    owner,
    `/collections/${collectionId}`,
  );
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const res: { rows: Row[]; nextCursor: string | null } = await getJson(
      page,
      owner,
      `/collections/${collectionId}/rows${cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`}`,
    );
    rows.push(...res.rows);
    cursor = res.rows.length === 0 ? null : res.nextCursor;
  } while (cursor !== null);

  expect(rows).toHaveLength(rawRows.length);
  expect(sorted(rows.map((r) => r.title.trim()))).toEqual(sorted(rawRows.map((r) => text(r["Event"]).trim())));

  const defs = bundle.properties.map((p) => p.def);
  expect(sorted(defs.map((d) => `${d.name}:${d.type}`))).toEqual(sorted(schema.properties.map((p) => `${p.name}:${p.type}`)));

  for (const p of schema.properties) {
    const def = defs.find((d) => d.name === p.name);
    if (def !== undefined) expectProperty(p, def, rows);
  }

  expect(bundle.views.map((v) => `${v.config.name}:${v.config.type}`)).toEqual(schema.views.map((v) => `${v.name}:${v.type}`));

  await expectFilteredViews(page);

  await expectBoardAndCalendar(page);
  await expectBodies(page, `/u/${owner.accountIndex}/w/${owner.slug}`, rows);
});

const COVER_URL = "https://images.example.com/cuj13-cover.png";

/** A copy of the export where one row has a link cover and the board previews page covers. */
function exportWithCover(rowId: string): string {
  const dir = mkdtempSync(join(tmpdir(), "tn-cuj13-"));
  cpSync(RAW, dir, { recursive: true });
  const rows = rawRows.map((r) => (r["id"] === rowId ? { ...r, cover: { type: "external", url: COVER_URL } } : r));
  writeFileSync(join(dir, "rows.json"), JSON.stringify(rows));
  const views = schema.views.map((v) => (v.type === "board" ? { ...v, cover: { type: "page_cover" } } : v));
  writeFileSync(join(dir, "schema.json"), JSON.stringify({ ...schema, views }));
  return dir;
}

async function expectImportedCover(page: Page, context: BrowserContext, phone = false): Promise<void> {
  const row = published[0];
  expect(row).toBeTruthy();
  const owner = await signIn(context, { email: uniqueEmail("core13c"), name: "Importer" });
  const dir = exportWithCover(text(row?.["id"]));
  try {
    await cliImport(owner.slug, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The cover host does not exist: answer for it, so the image loads.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await page.route(COVER_URL, (route) => route.fulfill({ contentType: "image/png", body: png }));
  await page.goto(`/u/${owner.accountIndex}/w/${owner.slug}`);
  if (phone) await page.getByRole("button", { name: /^Open sidebar/ }).click();
  await page.locator(".sidebar").getByRole("link", { name: "Event Planner", exact: true }).click();
  // Phones show one view pill in place of the tabs.
  await expect(phone ? page.locator(".view-pill") : page.getByRole("tab").first()).toBeVisible();
  const collectionId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const { rows } = await getJson<{ rows: (Row & { cover?: unknown })[] }>(page, owner, `/collections/${collectionId}/rows?limit=1000`);
  expect(rows.filter((r) => r.cover !== undefined).map((r) => r.cover)).toEqual([{ v: 1, kind: "link", url: COVER_URL }]);
  if (phone) {
    await page.locator(".view-pill").tap();
    await page.locator(".sheet").getByText("Pipeline", { exact: true }).tap();
    await expect(page.locator(".view-pill")).toContainText("Pipeline");
  } else await selectView(page, "Pipeline");
  await expect(page.locator(".b-col img")).toHaveCount(1);
  await expect(page.locator(".b-col img")).toHaveAttribute("src", COVER_URL);
}

test("CUJ 13: an imported page cover shows on the board", async ({ page, context }) => {
  test.setTimeout(180_000);
  await expectImportedCover(page, context);
});

test("CUJ 13: an imported page cover shows on the board on a phone", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const { viewport, userAgent, hasTouch, isMobile, deviceScaleFactor } = devices["Pixel 7"];
  const phone = { viewport, userAgent, hasTouch, isMobile, deviceScaleFactor };
  const context = await browser.newContext({ ...phone, ...(baseURL === undefined ? {} : { baseURL }) });
  await expectImportedCover(await context.newPage(), context, true);
  await context.close();
});
