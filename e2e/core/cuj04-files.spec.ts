// CUJ-4: a Files & media property: upload on a card's page, the card previews it, a second member
// sees it, and removing it clears both boards.
import { test } from "@playwright/test";
import { addView, bundle, def, expect, open, post, selectView, taskDb, team, viewSettings } from "./cuj04-helpers.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

test.setTimeout(90_000);

test("a file uploaded on a card shows as its preview for every member, until removed", async ({ browser, page, context }) => {
  const t = await team(browser, page, context);
  const db = await taskDb(t, [["T1", "Todo", 1]]);
  await post(t.a, `/api/v1/workspaces/${t.workspaceId}/collections/${db}/properties`, { name: "Attachments", type: "files", config: {} });
  expect(def((await bundle(t, db)).defs, "Attachments").type).toBe("files");
  await open(t, t.a, db);

  await addView(page, "Board");
  await viewSettings(page);
  await page.getByRole("radio", { name: "Files & media" }).click();
  await expect(page.getByRole("radio", { name: "Files & media" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await open(t, t.b, db);
  await selectView(t.b.page, "Board");

  const card = (p: typeof page) => p.locator(".b-card", { hasText: "T1" });
  await card(page).click();
  const value = page.locator(".editable.v-peek.type-files");
  await value.click();
  const editor = page.locator(".files-editor");
  await editor.getByTestId("files-input").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG });
  await expect(editor.getByRole("button", { name: "Remove photo.png" })).toBeVisible();
  await expect(value.getByRole("img", { name: "photo.png" })).toBeVisible();

  const preview = (p: typeof page) => card(p).locator(".b-preview--image img");
  await expect(preview(page)).toHaveCount(1);
  await expect(preview(t.b.page)).toHaveCount(1);
  await expect.poll(() => preview(t.b.page).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  await editor.getByRole("button", { name: "Remove photo.png" }).click();
  await expect(preview(page)).toHaveCount(0);
  await expect(preview(t.b.page)).toHaveCount(0);
  await t.b.context.close();
});
