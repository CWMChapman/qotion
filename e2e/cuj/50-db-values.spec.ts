import { randomUUID } from "node:crypto";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type SignedIn, signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 }, timezoneId: "America/Los_Angeles" });

interface Seeded {
  url: string;
  titleId: string;
  post: <T>(path: string, data: object) => Promise<T>;
}

/** A full-page database with the given extra properties, made through the API. */
async function seed(context: BrowserContext, user: SignedIn): Promise<Seeded & { collection: string }> {
  const headers = () => ({
    Origin: new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin,
    "X-TN-Account": String(user.accountIndex),
    "X-TN-User": user.userId,
    "X-TN-Mutation-Id": randomUUID(),
  });
  const base = `/api/v1/workspaces/${user.workspaceId}`;
  const post = async <T>(path: string, data: object): Promise<T> => {
    const res = await context.request.post(`${base}/${path}`, { headers: headers(), data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const tree = (await (await context.request.get(`${base}/pages/tree`, { headers: headers() })).json()) as { teams: Array<{ id: string }> };
  const made = await post<{ collection: { id: string }; properties: Array<{ def: { id: string; type: string } }> }>("collections", {
    parent: { type: "team", teamId: tree.teams[0]?.id },
    inline: false,
    title: "Values base",
  });
  const collection = made.collection.id;
  const titleId = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  return { collection, titleId, post, url: `/u/${user.accountIndex}/w/${user.slug}/p/${collection}` };
}

async function addProperty(db: Seeded & { collection: string }, name: string, body: { type: string; config?: object }): Promise<string> {
  return (await db.post<{ property: { def: { id: string } } }>(`collections/${db.collection}/properties`, { name, ...body })).property.def.id;
}

const saved = (page: Page, method: string, part: RegExp) =>
  page.waitForResponse((r) => r.request().method() === method && part.test(r.url()) && r.ok());

async function openPeek(page: Page, title: string) {
  const row = page.locator(".t-row.t-body").filter({ hasText: title });
  await row.hover();
  await row.locator(".open-btn").click();
  const peek = page.getByRole("complementary", { name: "Row peek" });
  await expect(peek).toBeVisible();
  return peek;
}

test("CUJ-50 a formula added in the table shows its value in every cell", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("cuj50f"), name: "Formula Tester" });
  const db = await seed(context, user);
  const score = await addProperty(db, "Score", { type: "number" });
  for (const n of [1, 999]) await db.post(`collections/${db.collection}/rows`, { props: { [score]: n } });
  await page.goto(db.url);

  await page.getByRole("button", { name: "+ Property" }).click();
  await page.getByRole("textbox", { name: "New property name" }).fill("Calc");
  const added = saved(page, "PUT", /\/views\//);
  await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Formula", exact: true }).click();
  await added;
  const column = async () => (await page.locator(".t-head .t-hname").allTextContents()).indexOf("Calc");
  const cells = async () => {
    const index = await column();
    return Promise.all((await page.locator(".t-row.t-body").all()).map((row) => row.locator(".t-cell").nth(index).innerText()));
  };
  await expect.poll(cells).toEqual(["0", "0"]);

  await page.locator(".t-hcell").filter({ hasText: /^Calc$/ }).click();
  await page.getByRole("menuitem", { name: "Edit property" }).click();
  await page.getByRole("textbox", { name: "Formula" }).fill('prop("Score") * 2');
  const stored = saved(page, "PUT", /\/properties\//);
  await page.getByRole("button", { name: "Save formula" }).click();
  await stored;
  await page.reload();
  await expect.poll(cells).toEqual(["2", "1998"]);
});

test("CUJ-50 typed dates and links are read as written or refused", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("cuj50d"), name: "Date Tester" });
  const db = await seed(context, user);
  await addProperty(db, "Due", { type: "date" });
  await addProperty(db, "Link", { type: "url" });
  await db.post(`collections/${db.collection}/rows`, { props: { [db.titleId]: [{ text: "Dated" }] } });
  await page.goto(db.url);
  const peek = await openPeek(page, "Dated");
  const value = (name: string) => peek.locator(".row-prop").filter({ hasText: name }).locator(".editable");

  const input = page.getByPlaceholder("Type a date…");
  const typeDate = async (text: string) => {
    await value("Due").click();
    await expect(input).toBeFocused();
    await input.fill(text);
    await input.press("Enter");
  };
  const year = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric" }).format(new Date());
  await typeDate("Dec 25");
  await expect(value("Due")).toHaveText(`December 25, ${year}`);
  await typeDate("2027-02-30");
  await expect(page.getByRole("alert").filter({ hasText: "Not a valid date" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(value("Due")).toHaveText(`December 25, ${year}`);
  await typeDate("2026-03-05");
  await expect(value("Due")).toHaveText("March 5, 2026");

  const box = page.locator(".text-editor textarea");
  for (const bad of ["javascript:alert(1)", "hello world"]) {
    await value("Link").click();
    await box.fill(bad);
    await box.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Not a valid link" })).toBeVisible();
    await box.fill("");
    await box.press("Enter");
    await expect(box).toHaveCount(0);
    await expect(value("Link").locator("a")).toHaveCount(0);
  }
  await value("Link").click();
  await box.fill("jane@example.com");
  const stored = saved(page, "PATCH", /\/rows\//);
  await box.press("Enter");
  await stored;
  await expect(value("Link").locator("a")).toHaveAttribute("href", "mailto:jane@example.com");
  await expect(value("Link").locator("a")).toHaveText("jane@example.com");
});

test("CUJ-50 board cards stay compact, name their checkbox and date the year", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("cuj50c"), name: "Card Tester" });
  const db = await seed(context, user);
  const select = async (name: string) => {
    const option = { id: randomUUID(), name: `${name} one`, color: "blue" };
    return { id: await addProperty(db, name, { type: "select", config: { options: [option] } }), option: option.id };
  };
  const group = await select("Group");
  const picks = [await select("Alpha"), await select("Beta"), await select("Gamma")];
  const done = await addProperty(db, "Budget OK", { type: "checkbox" });
  const due = await addProperty(db, "Due", { type: "date" });
  const props = Object.fromEntries([group, ...picks].map((p) => [p.id, p.option]));
  await db.post(`collections/${db.collection}/rows`, { props: { ...props, [db.titleId]: [{ text: "Card" }], [due]: { start: "2026-11-16" } } });
  const board = (name: string, extra: string[]) =>
    db.post(`collections/${db.collection}/views`, {
      name,
      type: "board",
      config: { visible: [db.titleId, ...picks.map((p) => p.id), ...extra], group: { propertyId: group.id, hideEmpty: false, sort: "manual" } },
    });
  await board("Compact", []);
  await board("Full", [done, due]);
  await page.goto(db.url);

  await page.getByRole("tab", { name: "Compact" }).click();
  const card = page.locator(".b-card").filter({ hasText: "Gamma one" });
  await expect(card).toBeVisible();
  expect((await card.boundingBox())?.height ?? 999).toBeLessThanOrEqual(110);

  await page.getByRole("tab", { name: "Full" }).click();
  await expect(card.locator(".card-check")).toHaveText("Budget OK");
  await expect(card).toContainText("Nov 16, 2026");
});
