// CUJ-4 on the imported Notion "Task List": its board and list views, page previews, description and created time.
import { test } from "@playwright/test";
import { bundle, cardTitles, def, expect, open, post, rows, selectView, team } from "./cuj04-helpers.ts";

test.use({ viewport: { width: 1400, height: 900 }, timezoneId: "UTC" });
test.setTimeout(420_000);

const DESCRIPTION = "A small invented task board.\nDrag a card as its status changes.";

test("the imported Task List has its views, previews, description and a read-only Date Created", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  try {
    const r = await post<{ collectionPageId: string; report: { unsupported: { kind: string }[] } }>(t.a, "/api/test/import", { workspaceSlug: t.slug, fixture: "task-list" });
    expect(r.report.unsupported.filter((u) => u.kind === "property" || u.kind === "view")).toEqual([]);
    const db = r.collectionPageId;
    await open(t, t.a, db);
    await expect(page.getByRole("tab")).toHaveText(["Board View", "List"]);
    await expect(page.getByRole("textbox", { name: "Database description" })).toHaveValue(DESCRIPTION);

    // Previews are derived by a job after the import wrote the bodies.
    const previewed = async () => ((await rows(t, db)) as unknown as { preview?: unknown }[]).filter((row) => row.preview !== undefined).length;
    await expect.poll(previewed, { timeout: 60_000 }).toBe(2);
    await page.reload();

    await test.step("board", async () => {
      await selectView(page, "Board View");
      await expect(cardTitles(page, "Next up")).toHaveText(["Sort the tool shed"]);
      await expect(cardTitles(page, "Sketches")).toHaveText(["Gather suggestions"]);
      const plan = page.locator(".b-card", { hasText: "Sort the tool shed" }).locator(".b-preview");
      await expect(plan.locator(".b-line--todo")).toHaveText(["Count the trowels", "Oil the shears", "Label the shelves", "Sweep the floor", ""]);
      await expect(plan.getByRole("img", { name: "Done" })).toHaveCount(1);
      await expect(plan.getByRole("img", { name: "To do" })).toHaveCount(4);
      await expect(page.locator(".b-card", { hasText: "Gather suggestions" }).locator(".b-preview")).toContainText("Ideas left in the box");
    });

    await test.step("list", async () => {
      await selectView(page, "List");
      const plan = page.locator(".list-row", { hasText: "Sort the tool shed" });
      await expect(plan.locator(".list-value")).toHaveText([/^December 7, 2026,? 9:15 AM$/]);
      await expect(page.locator(".list-row", { hasText: "Gather suggestions" }).locator(".list-value")).toHaveText([/^December 8, 2026,? 11:30 AM$/]);
    });

    await test.step("Date Created is read-only", async () => {
      const { defs } = await bundle(t, db);
      const created = def(defs, "Date Created");
      await page.locator(".list-row", { hasText: "Sort the tool shed" }).locator(".list-name").click();
      const value = page.locator(".peek").getByText(/December 7, 2026,? 9:15 AM/).first();
      await expect(value).toBeVisible();
      await value.click();
      await expect(page.locator(".dp-grid")).toHaveCount(0);
      expect(created.type).toBe("created_time");
    });
  } finally {
    await t.b.context.close();
  }
});
