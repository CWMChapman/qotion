import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.describe("CUJ-42 duplicate takes what is on screen", () => {
  test("text typed into a sub-page just before duplicating the root is in the copy", async ({ page, context }) => {
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj42"), name: "Fresh Copy Tester" });
    await page.goto(`/u/${accountIndex}/w/${slug}`);
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });

    const titleNewPage = async (title: string, before: string): Promise<string> => {
      await expect.poll(() => page.url()).not.toBe(before);
      await expect(page).toHaveURL(/\/p\/[^/]+$/);
      const id = new URL(page.url()).pathname.split("/").at(-1) ?? "";
      const saved = page.waitForResponse(
        (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${id}`) && res.ok(),
      );
      await page.getByLabel("Page title").fill(title);
      await saved;
      await expect(sidebar.locator(`[data-page-id="${id}"]`).first()).toContainText(title);
      return id;
    };

    let before = page.url();
    await sidebar.getByRole("button", { name: "New page", exact: true }).click();
    const rootId = await titleNewPage("Root", before);
    const rootRow = sidebar.locator(`[data-page-id="${rootId}"]`);
    before = page.url();
    await rootRow.hover();
    await rootRow.getByRole("button", { name: "Add sub-page in Root" }).click();
    await titleNewPage("G", before);

    const editor = page.locator(".bn-editor");
    await editor.click();
    await page.keyboard.type("typed right before the copy");
    await expect(editor).toContainText("typed right before the copy");

    // No wait for the server's debounced save: duplicate the root straight away.
    await rootRow.hover();
    await rootRow.getByRole("button", { name: "Actions for Root" }).click();
    before = page.url();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(() => page.url()).not.toBe(before);
    await expect(page.getByLabel("Page title")).toHaveValue("Root (copy)");

    const copyId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    const copyRow = sidebar.locator(`[data-page-id="${copyId}"]`);
    await copyRow.hover();
    await sidebar.getByRole("button", { name: "Expand Root (copy)", exact: true }).click();
    // The copy's child is the second "G" in the tree, listed after the copy.
    await sidebar.getByRole("link", { name: "G", exact: true }).last().click();
    await expect(page).not.toHaveURL(new RegExp(`/p/${copyId}$`));
    await expect(page.getByLabel("Page title")).toHaveValue("G");
    await expect(editor).toContainText("typed right before the copy");
  });
});
