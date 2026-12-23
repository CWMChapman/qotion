// CUJ-138 Cmd+K and Trash search find CJK text inside a run.
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.use({ viewport: { width: 1300, height: 850 } });

test("CUJ-138: 東京 finds a page in Cmd+K, and again in Trash search", async ({ page }) => {
  test.setTimeout(90_000);
  const user = await signIn(page.context(), { email: uniqueEmail("cuj138"), name: "CJK Search" });
  await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);
  const sidebar = page.getByRole("navigation", { name: "Sidebar" });
  await sidebar.getByRole("button", { name: "New page", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  const pageId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const saved = page.waitForResponse(
    (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${pageId}`) && res.ok(),
  );
  await page.getByLabel("Page title").fill("会議メモ東京");
  await saved;
  await page.getByLabel("Page title").blur();

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("combobox", { name: "Search" }).fill("東京");
  await expect(palette.getByRole("option", { name: /会議メモ東京/ })).toBeVisible();
  await page.keyboard.press("Escape");

  const row = sidebar.locator(`[data-page-id="${pageId}"]`);
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("link", { name: "Trash", exact: true }).click();
  const found = page.waitForResponse((res) => res.url().includes("scope=trash") && res.ok());
  await page.getByRole("searchbox", { name: "Search trash" }).fill("東京");
  const { hits } = (await (await found).json()) as { hits: { pageId: string }[] };
  expect(hits.map((hit) => hit.pageId)).toContain(pageId);
  await expect(page.locator(".trash-panel__row")).toContainText("会議メモ東京");
});
