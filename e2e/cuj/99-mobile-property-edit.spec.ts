import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { iphone14, pixel7 } from "../helpers/mobile.ts";

const LINK = "https://example.com/handbook";

/** A database with a URL, a select, a number and a text property, and one row with the URL filled. */
async function openRow(page: Page, context: BrowserContext): Promise<void> {
  const user = await signIn(context, { email: uniqueEmail("cuj99"), name: "Property Tester" });
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  const headers = () => ({ Origin: origin, "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId, "X-TN-Mutation-Id": randomUUID() });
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
    title: "Property editing",
  });
  const id = made.collection.id;
  const title = made.properties.find((p) => p.def.type === "title")?.def.id ?? "";
  const add = async (data: object) => (await post<{ property: { def: { id: string } } }>(`collections/${id}/properties`, data)).property.def.id;
  const website = await add({ name: "Website", type: "url" });
  const options = [
    { id: randomUUID(), name: "High", color: "red" },
    { id: randomUUID(), name: "Low", color: "blue" },
  ];
  await add({ name: "Priority", type: "select", config: { options } });
  await add({ name: "Estimate", type: "number" });
  await add({ name: "Notes", type: "text" });
  const { row } = await post<{ row: { id: string } }>(`collections/${id}/rows`, { props: { [title]: [{ text: "First row" }], [website]: LINK } });
  await context.route("https://example.com/**", (route) => route.fulfill({ body: "ok" }));
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}/p/${id}?peek=${row.id}`);
  await expect(page.locator("aside.peek").getByLabel("Row title")).toHaveValue("First row", { timeout: 20_000 });
  await page.locator("aside.peek").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
}

const prop = (page: Page, name: string) => page.locator("aside.peek .row-prop").filter({ hasText: name });
const value = (page: Page, name: string) => prop(page, name).locator(".editable");

async function expectTall(target: Locator): Promise<void> {
  await expect.poll(async () => (await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
}

/** A tap where the link's text is: the link itself ignores touches. */
async function tapLink(page: Page): Promise<void> {
  const box = (await value(page, "Website").locator(".url-text").boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

for (const [name, device] of [["Pixel 7", pixel7], ["iPhone 14", iphone14]] as const) {
  test.describe(`CUJ-99 mobile property editing, ${name}`, () => {
    test.use(device);

    test("PE-01: a filled URL opens its editor, which can open the link", async ({ page, context }) => {
      await openRow(page, context);
      const opened = context.waitForEvent("page", { timeout: 1000 }).then(
        () => true,
        () => false,
      );
      await tapLink(page);
      const sheet = page.getByRole("dialog", { name: "Website" });
      const input = sheet.getByRole("textbox", { name: "Website" });
      await expect(input).toHaveValue(LINK);
      await expect(input).toHaveAttribute("type", "url");
      await expect(input).toHaveAttribute("enterkeyhint", "done");
      await expect(input).toHaveCSS("font-size", "16px");
      expect(await opened).toBe(false);
      await expectTall(sheet.getByRole("button", { name: "Copy link" }));
      const link = sheet.getByRole("link", { name: "Open link" });
      await expectTall(link);
      const popup = context.waitForEvent("page");
      await link.tap();
      expect((await popup).url()).toBe(LINK);
    });

    test("PE-03: the number editor is a sheet with Done", async ({ page, context }) => {
      await openRow(page, context);
      await value(page, "Estimate").tap();
      const sheet = page.getByRole("dialog", { name: "Estimate" });
      const input = sheet.getByRole("textbox", { name: "Estimate" });
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute("inputmode", "decimal");
      await expect(input).toHaveAttribute("enterkeyhint", "done");
      await input.fill("42");
      const done = sheet.getByRole("button", { name: "Done" });
      await expectTall(done);
      await done.tap();
      await expect(sheet).toHaveCount(0);
      await expect(value(page, "Estimate")).toHaveText("42");
    });

    test("PE-03: the text editor is a sheet with Done", async ({ page, context }) => {
      await openRow(page, context);
      await value(page, "Notes").tap();
      const sheet = page.getByRole("dialog", { name: "Notes" });
      const input = sheet.getByRole("textbox", { name: "Notes" });
      await expect(input).toBeFocused();
      await expect(input).toHaveJSProperty("tagName", "TEXTAREA");
      await expect(input).toHaveAttribute("enterkeyhint", "done");
      await expect(input).toHaveCSS("font-size", "16px");
      await input.fill("Call back");
      await sheet.getByRole("button", { name: "Done" }).tap();
      await expect(sheet).toHaveCount(0);
      await expect(value(page, "Notes")).toHaveText("Call back");
    });

    test("PE-03: the filter search has a search return key", async ({ page, context }) => {
      await openRow(page, context);
      await page.goto(page.url().split("?")[0]!);
      await page.getByRole("button", { name: "Filter", exact: true }).tap();
      await expect(page.getByRole("textbox", { name: "Filter by…" })).toHaveAttribute("enterkeyhint", "search");
    });

    test("PE-02: Edit property is a full screen of 44px controls, and options reorder from their menu", async ({ page, context }) => {
      await openRow(page, context);
      await prop(page, "Priority").locator(".row-prop-btn").tap();
      await page.getByRole("menuitem", { name: "Edit property" }).tap();
      const sheet = page.getByRole("dialog", { name: "Edit property" });
      await expectTall(sheet.getByRole("button", { name: "Back" }));
      const propName = sheet.getByRole("textbox", { name: "Property name" });
      await expectTall(propName);
      await expect(propName).toHaveAttribute("enterkeyhint", "done");
      await expectTall(sheet.getByRole("button", { name: "Property type" }));
      await expectTall(sheet.getByRole("button", { name: "Add option" }));
      await expectTall(sheet.getByRole("button", { name: "Delete property" }));
      const rows = sheet.locator(".prop-editor__option");
      await expect(rows).toHaveText(["High", "Low"]);
      const more = rows.first().getByRole("button", { name: "Option actions" });
      await expectTall(more);
      await more.tap();
      await page.getByRole("menuitem", { name: "Move down" }).tap();
      await expect(rows).toHaveText(["Low", "High"]);
      await sheet.getByRole("button", { name: "Add option" }).tap();
      const newOption = sheet.getByRole("textbox", { name: "New option name" });
      await expect(newOption).toHaveAttribute("enterkeyhint", "done");
      await expectTall(newOption);
      await sheet.getByRole("button", { name: "Back" }).tap();
      await expect(sheet).toHaveCount(0);
      await value(page, "Priority").tap();
      await expect(page.locator(".popover--sheet .option-row")).toHaveText(["Low", "High"]);
    });
  });
}

test.describe("CUJ-99 desktop is unchanged", () => {
  test.use({ viewport: { width: 1300, height: 850 } });

  test("a URL opens on click, editors are popovers", async ({ page, context }) => {
    await openRow(page, context);
    const popup = context.waitForEvent("page");
    await value(page, "Website").locator(".url-text").click();
    await (await popup).close();
    await expect(page.locator(".text-editor")).toHaveCount(0);
    await value(page, "Estimate").click();
    await expect(page.locator(".popover.text-editor textarea")).toBeFocused();
    await expect(page.getByRole("button", { name: "Done" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await prop(page, "Priority").locator(".row-prop-btn").click();
    await page.getByRole("menuitem", { name: "Edit property" }).click();
    await expect(page.locator(".popover .prop-editor__drag")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Add an option" })).toBeVisible();
  });
});
