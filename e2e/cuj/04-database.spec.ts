import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

function uniqueSuffix(): string {
  return randomBytes(3).toString("hex");
}

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

async function createTeamWorkspace(
  context: BrowserContext,
  owner: SignedIn,
  name: string,
): Promise<{ id: string; slug: string }> {
  const res = await context.request.post("/api/v1/workspaces", {
    headers: {
      Origin: baseOrigin(),
      "X-TN-Account": String(owner.accountIndex),
      "X-TN-User": owner.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: { name },
  });
  if (!res.ok()) {
    throw new Error(`createTeamWorkspace: failed with ${res.status()}: ${await res.text()}`);
  }
  const body = (await res.json()) as { workspace: { id: string; slug: string } };
  return body.workspace;
}

async function addProperty(page: Page, label: string): Promise<void> {
  const created = page.waitForResponse(
    (res) => res.request().method() === "POST" && res.url().includes("/properties") && res.ok(),
  );
  await page.getByRole("button", { name: "+ Property" }).click();
  await page.getByRole("menu", { name: "Property types" }).or(page.locator(".prop-editor__type-menu")).getByRole("button", { name: label, exact: true }).click();
  await created;
}

test.describe("CUJ-4 database creation, 7 property types, views, and live board drag", () => {
  test("creates a full-page database via /database, adds 7 properties and 3 rows, switches views, and syncs board drag to Done", async ({
    page,
    context,
    browser,
  }) => {
    test.setTimeout(60_000);
    const suffix = uniqueSuffix();
    const a = await signIn(context, { email: uniqueEmail("cuj4a"), name: "Alice DB" });
    const teamWs = await createTeamWorkspace(context, a, `DB Space ${suffix}`);
    const emailB = uniqueEmail("cuj4b");
    await seedMember(context.request, {
      workspaceSlug: teamWs.slug,
      email: emailB,
      name: "Bob DB",
      role: "member",
    });

    // 1. A opens team workspace and creates a normal page via sidebar.
    await page.goto(`/u/${a.accountIndex}/w/${teamWs.slug}`);
    const newPageBtn = page.getByRole("button", { name: "New page in General" });
    await expect(newPageBtn).toBeVisible();
    await newPageBtn.click();
    await expect(page).toHaveURL(new RegExp(`/u/${a.accountIndex}/w/${teamWs.slug}/p/.+`));

    // 2. A types `/database` in the editor and picks Database (full-page database).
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

    // Navigates to /u/:n/w/:slug/p/:dbPageId and renders the Table view.
    await expect(page).toHaveURL(new RegExp(`/u/${a.accountIndex}/w/${teamWs.slug}/p/.+`));
    const dbUrl = page.url();
    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();

    // 3. A adds the 7 property types: Select, Status, Date, Number, Checkbox, URL, Formula.
    for (const label of ["Select", "Status", "Date", "Number", "Checkbox", "URL", "Formula"]) {
      await addProperty(page, label);
    }

    const tableHeader = page.locator(".t-head");
    for (const label of ["Name", "Select", "Status", "Date", "Number", "Checkbox", "URL", "Formula"]) {
      await expect(tableHeader.getByText(label, { exact: true })).toBeVisible();
    }

    // 4. A adds 3 rows and edits cells on the first row.
    const newRowBtn = page.locator("button.t-new");
    for (let i = 0; i < 3; i++) {
      const rowCreated = page.waitForResponse(
        (res) => res.request().method() === "POST" && res.url().includes("/rows") && res.ok(),
      );
      await newRowBtn.click();
      await rowCreated;
    }

    const rows = page.locator(".t-row.t-body");
    await expect(rows).toHaveCount(3);

    const row1Title = `Task Alpha ${suffix}`;
    const firstRow = rows.first();
    const titleCell = firstRow.locator(".t-cell.t-title .editable");
    await titleCell.click();
    const titleEditor = page.locator(".text-editor input, .text-editor textarea").first();
    await expect(titleEditor).toBeVisible();
    const rowPatched = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes("/rows/") && res.ok(),
    );
    await titleEditor.fill(row1Title);
    await titleEditor.press("Enter");
    await rowPatched;
    await expect(firstRow.getByText(row1Title)).toBeVisible();

    // Edit checkbox on row 1.
    const checkboxPatch = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes("/rows/") && res.ok(),
    );
    await firstRow.getByRole("checkbox", { name: "Checkbox" }).click();
    await checkboxPatch;
    await expect(firstRow.getByRole("checkbox", { name: "Checkbox" })).toBeChecked();

    // Edit number on row 1.
    await firstRow.locator(".t-cell.t-number .editable").click();
    const numInput = page.locator(".text-editor textarea").first();
    await expect(numInput).toBeVisible();
    const numPatch = page.waitForResponse(
      (res) => res.request().method() === "PATCH" && res.url().includes("/rows/") && res.ok(),
    );
    await numInput.fill("42");
    await numInput.press("Enter");
    await numPatch;
    await expect(firstRow.locator(".t-cell.t-number")).toContainText("42");

    // 5. A adds Board and Calendar views and switches between them.
    const addViewBtn = page.getByRole("button", { name: "Add view" });
    const boardCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/views") && res.ok(),
    );
    await addViewBtn.click();
    await page.getByRole("menuitem", { name: "Board" }).or(page.getByText("Board", { exact: true })).last().click();
    await boardCreated;
    await expect(page.locator(".board")).toBeVisible();

    const calCreated = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes("/views") && res.ok(),
    );
    await addViewBtn.click();
    await page.getByRole("menuitem", { name: "Calendar" }).or(page.getByText("Calendar", { exact: true })).last().click();
    await calCreated;
    await expect(page.locator(".calendar")).toBeVisible();

    // Switch back to Table, then Board.
    await page.getByRole("tab", { name: "Table" }).click();
    await expect(page.locator(".table")).toBeVisible();
    await page.getByRole("tab", { name: "Board" }).click();
    await expect(page.locator(".board")).toBeVisible();

    // 6. B opens the same board view in a second browser context.
    const contextB = await browser.newContext();
    try {
      const b = await signIn(contextB, { email: emailB, name: "Bob DB" });
      const pageB = await contextB.newPage();
      const boardUrlForB = new URL(page.url());
      boardUrlForB.pathname = boardUrlForB.pathname.replace(`/u/${a.accountIndex}/`, `/u/${b.accountIndex}/`);
      await pageB.goto(boardUrlForB.toString());
      await expect(pageB.locator(".board")).toBeVisible();
      await expect(pageB.getByText(row1Title)).toBeVisible();

      // 7. A drags the card to "Done"; B sees it move live via /ws row.updated.
      const cardA = page.locator(".b-card", { hasText: row1Title });
      const doneColA = page.locator(".b-col", { hasText: "Done" });
      await expect(cardA).toBeVisible();
      await expect(doneColA).toBeVisible();

      const movePatched = page.waitForResponse(
        (res) => res.request().method() === "PATCH" && res.url().includes("/rows/") && res.ok(),
      );
      await cardA.dragTo(doneColA);
      await movePatched;
      await expect(doneColA.getByText(row1Title)).toBeVisible();

      const doneColB = pageB.locator(".b-col", { hasText: "Done" });
      await expect(doneColB.getByText(row1Title)).toBeVisible({ timeout: 10_000 });
      await expect(new URL(dbUrl).pathname).toBeTruthy();
    } finally {
      await contextB.close();
    }
  });
});
