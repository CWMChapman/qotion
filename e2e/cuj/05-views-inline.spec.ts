import { randomBytes } from "node:crypto";
import { type Locator, type Page, expect, test } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

/** Picks `option` in the rule, sort or group picker called `label` (these replaced the native selects). */
async function pick(scope: Page | Locator, label: string, option: string): Promise<void> {
  await scope.getByRole("button", { name: label, exact: true }).click();
  const page = "page" in scope ? scope.page() : scope;
  await page.locator(".picker-menu").getByRole("menuitem", { name: option, exact: true }).click();
}

function uniqueSuffix(): string {
  return randomBytes(3).toString("hex");
}

test.describe("CUJ-5 view filters/sort/group/quick-chips, persistence, /table, /linked, and inline trash/undo", () => {
  test("persists AND/OR + relative-date filters, sort, group, quick chip across reload, and supports /table, /linked, and trash/undo", async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    const suffix = uniqueSuffix();
    const { accountIndex, slug } = await signIn(context, { email: uniqueEmail("cuj5"), name: "CUJ5 User" });

    // 1. Create a normal page and create a full-page database via `/database`.
    await page.goto(`/u/${accountIndex}/w/${slug}`);
    await page.getByRole("button", { name: "New page in General" }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${accountIndex}/w/${slug}/p/.+`));

    const editor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.click();
    await page.keyboard.type("/database");
    const dbCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/collections") && res.ok(),
    );
    await page.getByRole("option", { name: /Full-page database/i }).first().click();
    await dbCreated;
    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
    const sourceDbUrl = page.url();

    // Give the source database a distinct title so LinkedPicker shows it clearly.
    const sourceDbTitle = `Roadmap ${suffix}`;
    const dbTitleInput = page.getByLabel("Page title");
    const titleSaved = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes("/pages/") && res.ok(),
    );
    await dbTitleInput.fill(sourceDbTitle);
    await titleSaved;

    // 2. Add Select, Status, Date properties.
    for (const label of ["Select", "Status", "Date"]) {
      const propCreated = page.waitForResponse(
        (res) => res.request().method() === "POST" && res.url().includes("/properties") && res.ok(),
      );
      await page.getByRole("button", { name: "+ Property" }).click();
      await page.locator(".prop-editor__type-menu").getByRole("button", { name: label, exact: true }).click();
      await propCreated;
    }

    // Add 1 row and create a Select option "Blog" inline so Select has an option.
    const rowCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/rows") && res.ok(),
    );
    await page.locator("button.t-new").click();
    await rowCreated;

    const firstRow = page.locator(".t-row.t-body").first();
    await firstRow.locator(".t-cell.t-select .editable").click();
    const optSearch = page.getByPlaceholder(/Search or create/i).or(page.locator("input").last());
    await optSearch.fill("Blog");
    const optUpdated = page.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url().includes("/properties/") && res.ok(),
    );
    await page.getByRole("button", { name: /Create "Blog"|Blog/i }).first().click();
    await optUpdated;

    // 3. Open Filter/Sort/Group chip bar and configure:
    //    AND: Status is not Done, + nested OR group: Date is within This week / Select is Blog
    await page.getByRole("button", { name: "Filter" }).click();

    // The Filter icon opens the rule list of a view without rules: add Status is not Done.
    await page.getByRole("menuitem", { name: "Status", exact: true }).click();
    const rule0 = page.locator(".rule-edit").nth(0);
    await pick(rule0, "Condition", "is not");
    await pick(rule0, "Option", "Done");

    // Add nested OR group: Date is within This week OR Select is Blog.
    await page.getByRole("button", { name: "+ Add group" }).first().click();
    const nestedGroup = page.locator(".rule-group.depth-2");
    await nestedGroup.getByRole("button", { name: "+ Add rule" }).click();
    await nestedGroup.getByRole("button", { name: "+ Add rule" }).click();
    await pick(nestedGroup, "Match", "Any of the following");

    const nestedRule0 = nestedGroup.locator(".rule-edit").nth(0);
    await pick(nestedRule0, "Property", "Date");
    await pick(nestedRule0, "Condition", "is within");
    await pick(nestedRule0, "Relative range", "This week");

    const nestedRule1 = nestedGroup.locator(".rule-edit").nth(1);
    await pick(nestedRule1, "Property", "Select");

    // Close Rules popover by pressing Escape.
    await page.keyboard.press("Escape");

    // Sort by Date.
    await page.locator(".filter-bar").getByRole("button", { name: /Sort/i }).click();
    await page.getByText("Add sort", { exact: true }).click();
    await pick(page, "Sort property", "Date");
    await page.keyboard.press("Escape");

    // Group by Select.
    await page.locator(".view-tools").getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Group/ }).click();
    await pick(page, "Group by property", "Select");
    await page.keyboard.press("Escape");

    // Add a quick-filter chip (Select).
    const viewSaved = page.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url().includes("/views/") && res.ok(),
    );
    await page.locator(".filter-bar").getByRole("button", { name: /\+ Add filter|Quick filter/i }).click();
    await page.locator(".menu-item", { hasText: /^Select$/ }).click();
    await viewSaved;

    // Reload and verify filter, sort, group, and quick-filter chip persisted.
    await page.reload();
    await expect(page.locator(".filter-bar").getByRole("button", { name: /3 rules/i })).toBeVisible();
    await expect(page.locator(".filter-bar").getByRole("button", { name: /Date/i })).toBeVisible();
        await expect(page.locator(".filter-bar").getByRole("button", { name: /^Select/i })).toBeVisible();
    await page.locator(".view-tools").getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /Group.*Select/ })).toBeVisible();
    await page.keyboard.press("Escape");

    // 4. Create a normal page and insert an inline database via `/table` and a linked view via `/linked`.
    await page.getByRole("button", { name: "New page in General" }).click();
    await expect(page).toHaveURL(new RegExp(`/u/${accountIndex}/w/${slug}/p/.+`));

    const hostEditor = page.locator('.bn-editor[contenteditable="true"]');
    await expect(hostEditor).toBeVisible();
    await hostEditor.click();

    await page.keyboard.type("/database");
    const inlineDbCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/collections") && res.ok(),
    );
    await page.getByRole("option", { name: /Database – inline/ }).click();
    await inlineDbCreated;
    await expect(page.locator(".database-view-block")).toHaveCount(1);

    // Insert a linked view of sourceDbTitle via `/linked`.
    await hostEditor.click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("/linked");
    await page.getByRole("option", { name: /Linked database/i }).first().click();
    const picker = page.getByRole("dialog", { name: "Link a database" });
    await expect(picker).toBeVisible();
    const linkedViewCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/views") && res.ok(),
    );
    await picker.getByRole("button", { name: sourceDbTitle }).click();
    await linkedViewCreated;
    await expect(page.locator(".database-view-block")).toHaveCount(2);

    // Filter the linked view (the second database-view-block) -> source DB's own view stays unchanged.
    const linkedBlock = page.locator(".database-view-block").nth(1);
    await linkedBlock.getByRole("button", { name: "Filter" }).click();
    const linkedViewSaved = page.waitForResponse(
      (res) => res.request().method() === "PUT" && res.url().includes("/views/") && res.ok(),
    );
    await page.getByRole("menuitem", { name: "Name", exact: true }).click();
    await linkedViewSaved;
    await page.keyboard.press("Escape");

    // Check source DB still has 3 rules (not 4 or 1).
    const hostPageUrl = page.url();
    await page.goto(sourceDbUrl);
    await expect(page.locator(".filter-bar").getByRole("button", { name: /3 rules/i })).toBeVisible();

    // 5. Return to host page, delete the inline DB block, check Trash lists it, then undo (Ctrl/Meta+Z).
    await page.goto(hostPageUrl);
    await expect(page.locator(".database-view-block")).toHaveCount(2);

    // Delete the first database-view-block (the inline DB) via its side menu drag handle -> Delete.
    const inlineBlock = page.locator(".database-view-block").first();
    await inlineBlock.hover();
    const dragBtn = page.locator(".bn-side-menu button[aria-label*='Open block menu'], .bn-side-menu [data-test='dragHandle']").first();
    await dragBtn.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect(page.locator(".database-view-block")).toHaveCount(1);

    // Poll Trash in a second tab (keeping the host editor mounted so its undo stack stays intact).
    const trashPage = await context.newPage();
    try {
      await trashPage.goto(`/u/${accountIndex}/w/${slug}/trash`);
      await expect
        .poll(
          async () => {
            await trashPage.reload();
            await expect(trashPage.locator(".trash-panel")).not.toContainText("Loading trash…");
            return await trashPage.locator(".trash-panel").innerText();
          },
          { timeout: 15_000, intervals: [1500, 2000, 2000] },
        )
        .toContain("Untitled");

      // Undo in the host editor -> block renders again, and Trash no longer lists it.
      await page.bringToFront();
      await hostEditor.locator("p").first().click();
      await page.keyboard.press("ControlOrMeta+z");
      await expect(page.locator(".database-view-block")).toHaveCount(2, { timeout: 10_000 });

      await expect
        .poll(
          async () => {
            await trashPage.reload();
            await expect(trashPage.locator(".trash-panel")).not.toContainText("Loading trash…");
            return await trashPage.locator(".trash-panel").innerText();
          },
          { timeout: 15_000, intervals: [1500, 2000, 2000] },
        )
        .toContain("Trash is empty.");
    } finally {
      await trashPage.close();
    }
  });
});
