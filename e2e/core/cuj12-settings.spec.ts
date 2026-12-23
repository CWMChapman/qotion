// CUJ 12: theme/accent persist, profile name/avatar, notification prefs persist.
// Already covered, not repeated: reload + second tab + offline theme (cuj/41), neutral/blue accent (cuj/44),
// name form validation (AccountTab unit test), delivery effect of prefs (core/cuj02).
import { randomBytes, randomUUID } from "node:crypto";
import { expect as baseExpect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 180_000 });

const origin = () => new URL(process.env["BASE_URL"] ?? "http://localhost:4363").origin;
const home = (u: SignedIn) => `/u/${u.accountIndex}/w/${u.slug}`;
const newContext = (browser: Browser) => browser.newContext({ viewport: { width: 1300, height: 850 } });

async function uiSignIn(page: Page, email: string, name: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/u\/\d+\/w\//);
}

/** Settings is a modal over the sidebar. */
async function closeSettings(page: Page): Promise<void> {
  const close = page.getByRole("button", { name: "Close settings" });
  if (await close.isVisible()) await close.click();
}

async function logOut(page: Page): Promise<void> {
  await closeSettings(page);
  await page.locator(".account-switcher__trigger").click();
  await page.getByRole("button", { name: /^Log out/ }).click();
  await expect(page).toHaveURL(/\/sign-in/);
}

async function settingsTab(page: Page, tab: string): Promise<void> {
  await closeSettings(page);
  await page.locator(".account-switcher__trigger").click();
  await page.locator(".account-switcher__popover").getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: new RegExp(`^${tab}(,|$)`) }).click();
}

async function saved(page: Page, path: string, action: () => Promise<unknown>): Promise<void> {
  const response = page.waitForResponse((r) => ["PUT", "PATCH", "POST"].includes(r.request().method()) && r.url().includes(path));
  await action();
  expect((await response).ok()).toBe(true);
}

async function expectTheme(page: Page): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "teal");
}

test("mode, accent and level follow the account across sign-out and onto a new device", async ({ browser }) => {
  const first = await newContext(browser);
  const second = await newContext(browser);
  try {
    const email = uniqueEmail("core12-theme");
    const user = await signIn(first, { email, name: "Theo" });
    const page = await first.newPage();
    await page.goto(home(user));
    await settingsTab(page, "Appearance");
    for (const name of [/^Dark$/, /^Teal$/, /Tinted surfaces$/]) {
      await saved(page, "/api/v1/me/prefs", () => page.getByRole("button", { name }).click());
    }
    await expectTheme(page);

    const other = await second.newPage();
    await other.goto("/sign-in");
    await uiSignIn(other, email, "Theo");
    await expectTheme(other);
    await settingsTab(other, "Appearance");
    for (const name of [/^Dark$/, /^Teal$/, /Tinted surfaces$/]) {
      await expect(other.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    }

    await logOut(page);
    await uiSignIn(page, email, "Theo");
    await expectTheme(page);
    await settingsTab(page, "Appearance");
    await expect(page.getByRole("button", { name: /Tinted surfaces$/ })).toHaveAttribute("aria-pressed", "true");
  } finally {
    await first.close();
    await second.close();
  }
});

test("a renamed profile shows everywhere to the user and to a teammate, with a matching initial avatar", async ({ browser }) => {
  const ctxA = await newContext(browser);
  const ctxB = await newContext(browser);
  try {
    const rand = randomBytes(3).toString("hex");
    const oldName = `Olive ${rand}`;
    const newName = `Zelda ${rand}`;
    const emailA = uniqueEmail("core12-a");
    const emailB = uniqueEmail("core12-b");
    const a = await signIn(ctxA, { email: emailA, name: oldName });
    const created = await ctxA.request.post("/api/v1/workspaces", {
      headers: { Origin: origin(), "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId, "X-TN-Mutation-Id": randomUUID() },
      data: { name: `Core12 ${rand}` },
    });
    const slug = ((await created.json()) as { workspace: { slug: string } }).workspace.slug;
    await seedMember(ctxA.request, { workspaceSlug: slug, email: emailB, name: `Bram ${rand}`, role: "member" });
    const b = await signIn(ctxB, { email: emailB, name: `Bram ${rand}` });

    // A leaves a comment under the old name.
    const pageA = await ctxA.newPage();
    await pageA.goto(`/u/${a.accountIndex}/w/${slug}`);
    await pageA.getByRole("navigation", { name: "Sidebar" }).getByRole("button", { name: "New page in General", exact: true }).click();
    await expect(pageA).toHaveURL(/\/p\/[^/?#]+$/);
    const pageId = new URL(pageA.url()).pathname.split("/").at(-1)!;
    await pageA.getByRole("main").getByRole("button", { name: "Comments", exact: true }).click();
    await pageA.getByRole("textbox", { name: "Comment on this page" }).fill(`by-a-${rand}`);
    await pageA.getByRole("region", { name: "Comment on this page" }).getByRole("button", { name: "Comment", exact: true }).click();
    await expect(pageA.locator(".comments-panel [data-thread-id]")).toContainText(`by-a-${rand}`);

    await pageA.goto(`/u/${a.accountIndex}/w/${slug}`);
    await settingsTab(pageA, "My account");
    const form = pageA.getByRole("form", { name: "My account" });
    await expect(form.locator(".my-account__avatar")).toHaveText("O");
    await form.getByLabel("Preferred name").fill(newName);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(pageA.getByText(/^Saved\.?$/)).toBeVisible();
    await expect(form.locator(".my-account__avatar")).toHaveText("Z");
    await pageA.reload();
    await expect(pageA.getByLabel("Preferred name")).toHaveValue(newName);
    await expect(pageA.getByRole("link", { name: `My account, ${newName}` })).toBeVisible();

    const pageB = await ctxB.newPage();
    await pageB.goto(`/u/${b.accountIndex}/w/${slug}/settings/members`);
    await expect(pageB.getByRole("dialog").getByText(newName)).toBeVisible();
    await expect(pageB.getByRole("dialog").getByText(oldName)).toHaveCount(0);
    await pageB.goto(`/u/${b.accountIndex}/w/${slug}/p/${pageId}`);
    await pageB.getByRole("main").getByRole("button", { name: "Comments", exact: true }).click();
    const thread = pageB.locator(".comments-panel [data-thread-id]");
    await expect(thread).toContainText(newName);
    await expect(thread).not.toContainText(oldName);
    await pageB.getByRole("textbox", { name: "Reply" }).click();
    await pageB.keyboard.type("@Zel");
    await expect(pageB.getByRole("option", { name: newName, exact: true })).toBeVisible();
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("notification preferences persist per workspace across reload and a new device", async ({ browser }) => {
  const first = await newContext(browser);
  const second = await newContext(browser);
  try {
    const rand = randomBytes(3).toString("hex");
    const email = uniqueEmail("core12-n");
    const user = await signIn(first, { email, name: "Nora" });
    const created = await first.request.post("/api/v1/workspaces", {
      headers: { Origin: origin(), "X-TN-Account": String(user.accountIndex), "X-TN-User": user.userId, "X-TN-Mutation-Id": randomUUID() },
      data: { name: `Other ${rand}` },
    });
    const otherSlug = ((await created.json()) as { workspace: { slug: string } }).workspace.slug;

    const page = await first.newPage();
    await page.goto(home(user));
    await settingsTab(page, "Notifications");
    const push = page.getByRole("combobox", { name: "Push notifications" });
    const mail = page.getByRole("combobox", { name: "Email notifications" });
    const digest = page.getByRole("switch", { name: "Daily digest" });
    const mute = page.getByRole("switch", { name: "Mute this workspace" });
    // "Mentions only" is the default: move off it first, so that choosing it saves.
    await saved(page, "/notifications/", () => push.selectOption("all"));
    await saved(page, "/notifications/", () => push.selectOption("mentions"));
    await expect(mail).toBeEnabled();
    await saved(page, "/notifications/", () => mail.selectOption("all"));
    await expect(digest).toBeEnabled();
    await saved(page, "/notifications/", () => digest.click());
    await expect(mute).toBeEnabled();
    await saved(page, "/notifications/", () => mute.click());

    const check = async (target: Page): Promise<void> => {
      const level = (name: string) => target.getByRole("combobox", { name });
      await expect(target.getByRole("switch", { name: "Mute this workspace" })).toBeChecked();
      await expect(target.getByRole("switch", { name: "Daily digest" })).toBeChecked();
      await expect(level("Push notifications")).toHaveValue("mentions");
      await expect(level("Email notifications")).toHaveValue("all");
    };
    await page.reload();
    await check(page);

    const other = await second.newPage();
    await other.goto("/sign-in");
    await uiSignIn(other, email, "Nora");
    await other.goto(page.url());
    await check(other);

    // The second workspace keeps its own defaults.
    await other.goto(`/u/${new URL(other.url()).pathname.split("/")[2]}/w/${otherSlug}/settings/notifications`);
    await expect(other.getByRole("switch", { name: "Mute this workspace" })).not.toBeChecked();
    await expect(other.getByRole("switch", { name: "Daily digest" })).not.toBeChecked();
    await expect(other.getByRole("combobox", { name: "Email notifications" })).toHaveValue("mentions");
  } finally {
    await first.close();
    await second.close();
  }
});
