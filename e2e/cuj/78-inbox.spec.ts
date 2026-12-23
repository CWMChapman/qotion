import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Locator } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

async function post<T>(request: APIRequestContext, who: SignedIn, call: { path: string; data: object }): Promise<T> {
  const origin = new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
  const res = await request.post(call.path, {
    headers: {
      Origin: origin,
      "X-TN-Account": String(who.accountIndex),
      "X-TN-User": who.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: call.data,
  });
  if (!res.ok()) throw new Error(`${call.path}: ${res.status()} ${await res.text()}`);
  return (await res.json()) as T;
}

async function textX(item: Locator, label: string): Promise<number> {
  const box = await item.getByText(label, { exact: true }).boundingBox();
  if (box === null) throw new Error(`no box for ${label}`);
  return box.x;
}

test.describe("CUJ-78 Inbox and watch items", () => {
  test("keyboard, Escape layering, Unread after Mark all read, menu icons, no watch errors", async ({
    page,
    context,
    browser,
  }) => {
    test.setTimeout(90_000);
    const watchErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = `${msg.text()} ${msg.location().url}`;
      if (text.includes("watches")) watchErrors.push(text);
    });
    const rand = randomBytes(3).toString("hex");
    const a = await signIn(context, { email: uniqueEmail("inbox78-a"), name: `Ann ${rand}` });
    const { workspace } = await post<{ workspace: { id: string; slug: string } }>(context.request, a, {
      path: "/api/v1/workspaces",
      data: { name: `Inbox ${rand}` },
    });
    const home = `/u/${a.accountIndex}/w/${workspace.slug}`;
    await page.goto(home);
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    await sidebar.getByRole("button", { name: "New page in General", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/[^/]+$/);
    const pageUrl = page.url();
    const pageId = new URL(pageUrl).pathname.split("/").at(-1) ?? "";

    const ctxB = await browser.newContext();
    const threadIds: string[] = [];
    try {
      const emailB = uniqueEmail("inbox78-b");
      await seedMember(context.request, { workspaceSlug: workspace.slug, email: emailB, name: "Ben", role: "member" });
      const b = await signIn(ctxB, { email: emailB, name: "Ben" });
      for (const text of ["first ", "second "]) {
        const res = await post<{ thread: { id: string } }>(ctxB.request, b, {
          path: "/api/v1/comments/threads",
          data: { pageId, body: { v: 1, spans: [{ type: "text", text }, { type: "mention", userId: a.userId }] } },
        });
        threadIds.push(res.thread.id);
        // Each mention must be in the Inbox before the next, so the list order is known.
        await expect
          .poll(
            async () => {
              const list = await context.request.get(`/api/v1/notifications?workspaceId=${workspace.id}`, {
                headers: { "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId },
              });
              return ((await list.json()) as { unreadCount: number }).unreadCount;
            },
            { timeout: 20_000 },
          )
          .toBe(threadIds.length);
      }
    } finally {
      await ctxB.close();
    }

    await page.reload();
    await expect(sidebar.getByRole("button", { name: "Inbox, 2 unread" })).toBeVisible();
    const inboxButton = sidebar.getByRole("button", { name: /^Inbox/ });
    const panel = page.getByRole("complementary", { name: "Inbox" });
    const rows = panel.locator(".inbox-panel__item");

    // Keyboard: focus lands in the panel, arrows move, Tab stays inside, Enter opens.
    await inboxButton.focus();
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toBeFocused();
    for (let i = 0; i < 8; i += 1) await page.keyboard.press("Tab");
    expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await rows.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`\\?thread=${threadIds[0]}`));

    // One Escape closes the Inbox only.
    // A page thread opens in the page discussion, not in the panel.
    const comments = page.getByRole("region", { name: "Discussions" });
    await expect(comments).toBeVisible();
    await inboxButton.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(comments).toBeVisible();

    // Unread + Mark all read empties the view and keeps focus in the panel.
    await inboxButton.click();
    await panel.getByRole("button", { name: "Unread", exact: true }).click();
    await expect(rows).toHaveCount(1);
    await panel.getByRole("button", { name: "Mark all read" }).click();
    await expect(panel.getByText("No unread notifications")).toBeVisible();
    await expect(rows).toHaveCount(0);
    expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await panel.getByRole("button", { name: "Close inbox" }).click();

    // Watch labels line up with the other menu labels.
    await page.goto(pageUrl);
    await page.getByRole("button", { name: "Page actions" }).click();
    const copyX = await textX(page.getByRole("menuitem", { name: "Copy link" }), "Copy link");
    for (const label of ["Watch page", "Mute page", "Default notifications"]) {
      const x = await textX(page.getByRole("menuitem", { name: label }), label);
      expect(Math.abs(x - copyX)).toBeLessThanOrEqual(1);
    }

    // Duplicate, open the copy's menu, trash it: the watch lookup never fails.
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect.poll(() => page.url()).not.toBe(pageUrl);
    const copyUrl = page.url();
    const copyId = new URL(copyUrl).pathname.split("/").at(-1) ?? "";
    const watched = page.waitForResponse((res) => res.url().includes("/notifications/watches/"));
    await page.getByRole("button", { name: "Page actions" }).click();
    expect((await watched).ok()).toBe(true);
    await page.getByRole("menuitem", { name: "Move to Trash" }).click();
    const headers = { "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId };
    await expect(page.getByRole("status").filter({ hasText: /to Trash/ })).toBeVisible();
    expect((await page.request.get(`/api/v1/notifications/watches/${copyId}`, { headers })).status()).toBe(200);
    await page.goto(copyUrl);
    await page.getByRole("button", { name: "Page actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Restore" })).toBeVisible();
    expect(watchErrors).toEqual([]);
  });
});
