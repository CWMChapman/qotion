import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

test.describe("CUJ-21 database actions", () => {
  test.setTimeout(120_000);
  test("duplicates/deletes rows from table & board, renames/duplicates/deletes views, and renames/duplicates/deletes database", async ({
    page,
    context,
  }) => {
    const user = await signIn(context, { email: uniqueEmail("cuj21"), name: "DB Actions Tester" });
    await page.goto(`/u/${user.accountIndex}/w/${user.slug}`);

    const rand = randomBytes(3).toString("hex");
    await page.getByRole("button", { name: "New page in General", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);

    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.click();
    await page.keyboard.type("/database");
    const dbOption = page.getByRole("option", { name: /Full-page database/i }).first();
    await expect(dbOption).toBeVisible();
    const dbCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/collections") && res.ok(),
    );
    await dbOption.click();
    await dbCreated;

    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
    const dbUrl = page.url();

    // 1. Create a row via New, then duplicate and delete it from the table row handle menu.
    const tools = page.locator(".view-tools");
    const rowCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/rows") && res.ok(),
    );
    await tools.getByRole("button", { name: "New", exact: true }).click();
    await rowCreated;
    // "New" opens the new row in the peek panel, which covers the toolbar; close it.
    await expect(page.getByRole("complementary", { name: "Row peek" })).toBeVisible();
    await page.getByRole("button", { name: "Close peek" }).click();
    await expect(page.getByRole("complementary", { name: "Row peek" })).toHaveCount(0);

    const firstRow = page.locator(".t-row.t-body").first();
    await expect(firstRow).toBeVisible();
    await firstRow.hover();
    await firstRow.getByRole("button", { name: "Row actions", exact: true }).click();
    const dupRes = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/duplicate") && res.ok(),
    );
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await dupRes;
    await expect(page.locator(".t-row.t-body")).toHaveCount(2);

    // Delete the second row via table row handle -> Undo toast -> Delete again.
    const secondRow = page.locator(".t-row.t-body").nth(1);
    await secondRow.hover();
    await secondRow.getByRole("button", { name: "Row actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(page.locator(".t-row.t-body")).toHaveCount(1);
    const toast = page.getByRole("status").filter({ hasText: "Moved to Trash" });
    await expect(toast).toBeVisible();
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".t-row.t-body")).toHaveCount(2);

    // 2. Add a Select property (a board needs a group), then a Board view, test card menu (Duplicate & Delete), then view tab Rename / Duplicate / Delete.
    await page.getByRole("button", { name: "+ Property" }).click();
    await page.locator(".prop-editor__type-menu").getByRole("button", { name: "Select", exact: true }).click();
    await expect(page.locator(".prop-editor__type-menu")).toHaveCount(0);
    await expect(page.getByText("Select", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Add view" }).click();
    await page.getByRole("menuitem", { name: "Board" }).click();
    await expect(page.getByRole("tab", { name: "Board", selected: true })).toBeVisible();

    const firstCard = page.locator(".b-card").first();
    await expect(firstCard).toBeVisible();
    await firstCard.hover();
    await firstCard.getByRole("button", { name: "Card actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect(page.locator(".b-card")).toHaveCount(3);

    await firstCard.hover();
    await firstCard.getByRole("button", { name: "Card actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    await expect(page.locator(".b-card")).toHaveCount(2);

    // View tab menu: Rename, Duplicate view, Delete view.
    await page.getByRole("button", { name: "View actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const renameInput = page.getByRole("textbox", { name: "Rename view" });
    await expect(renameInput).toBeVisible();
    await renameInput.fill(`Board ${rand}`);
    await renameInput.press("Enter");
    await expect(page.getByRole("tab", { name: `Board ${rand}` })).toBeVisible();

    await page.getByRole("button", { name: "View actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Duplicate view" }).click();
    await expect(page.getByRole("tab", { name: `Board ${rand} (copy)` })).toBeVisible();

    await page.getByRole("button", { name: "View actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Delete view" }).click();
    const delViewDialog = page.getByRole("dialog", { name: "Delete view?" });
    await expect(delViewDialog).toBeVisible();
    await delViewDialog.getByRole("button", { name: "Delete view" }).click();
    await expect(page.getByRole("tab", { name: `Board ${rand} (copy)` })).toHaveCount(0);

    // 3. A full-page database has the page chrome (CHROME-05): title edit, Duplicate, Move to Trash.
    const dbTitle = page.getByLabel("Page title");
    const dbPageId = new URL(dbUrl).pathname.split("/").at(-1) ?? "";
    const titleSaved = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes(`/pages/${dbPageId}`) && res.ok(),
    );
    await dbTitle.fill(`Tracker ${rand}`);
    await expect(dbTitle).toHaveValue(`Tracker ${rand}`);
    await titleSaved;

    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(() => page.url()).not.toBe(dbUrl);
    await expect(page.getByLabel("Page title")).toHaveValue(`Tracker ${rand} (copy)`);

    const copyUrl = page.url();
    await page.getByRole("button", { name: "Page actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    // TRASH-11: the page stays open and says it is in Trash.
    await expect(page.getByText("This page is in Trash")).toBeVisible();
    expect(page.url()).toBe(copyUrl);
  });
});
