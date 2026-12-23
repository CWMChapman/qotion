import { expect as baseExpect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

// A cold dev server takes several seconds to serve the first workspace load.
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 90_000 });


function home(user: SignedIn): string {
  return `/u/${user.accountIndex}/w/${user.slug}`;
}

async function openSwitcher(page: Page): Promise<void> {
  await page.locator(".account-switcher__trigger").click();
}

/** Creates a shared workspace from the switcher; the signed-in user owns it. */
async function createSharedWorkspace(page: Page, name: string): Promise<void> {
  await openSwitcher(page);
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await page.getByLabel("Workspace name").fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator(".account-switcher__trigger")).toContainText(name);
}

test("signing out in one tab moves the others off that account", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("e76-a"), name: "Ann" });
  await page.goto(home(user));
  await page.getByRole("button", { name: /^New page/ }).first().click();
  await expect(page.locator(".page-body [contenteditable]").first()).toBeVisible();

  const other = await context.newPage();
  await other.goto(home(user));
  await openSwitcher(other);
  await other.getByRole("button", { name: /^Log out/ }).click();

  await expect(page).toHaveURL(/\/sign-in/, { timeout: 2000 });
  await expect(page.locator(".page-body [contenteditable]")).toHaveCount(0);
});

test("signing out account 2 elsewhere leaves account 1 able to create pages", async ({ page, context }) => {
  const first = await signIn(context, { email: uniqueEmail("e76-b"), name: "Bea" });
  const secondEmail = uniqueEmail("e76-c");
  const second = await signIn(context, { email: secondEmail, name: "Cal" });
  await page.goto(home(first));
  await expect(page.locator(".account-switcher__trigger")).toBeVisible();

  const other = await context.newPage();
  await other.goto(home(second));
  await openSwitcher(other);
  await other.getByRole("button", { name: `Log out ${secondEmail}` }).click();
  await expect(other).toHaveURL(new RegExp(`/w/${first.slug}`));

  await page.getByRole("button", { name: /^New page/ }).first().click();
  await expect(page.locator(".page-body [contenteditable]").first()).toBeVisible();
  await expect(page.getByText("connection is closing")).toHaveCount(0);
});

test("a URL for a missing account keeps the destination; a non-numeric one is not found", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("e76-d"), name: "Dee" });
  await page.goto("/u/3/w/x/settings/members");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fu%2F3%2Fw%2Fx%2Fsettings%2Fmembers&add=1/);

  await page.goto(`/u/abc/w/${user.slug}`);
  await expect(page.getByRole("link", { name: "Go home" })).toBeVisible();
});

test("workspace rename, emoji icon, offline save and Invite members", async ({ page, context }) => {
  const user = await signIn(context, { email: uniqueEmail("e76-e"), name: "Eve" });
  await page.goto(home(user));
  await createSharedWorkspace(page, "🚀 Shared");
  const trigger = page.locator(".account-switcher__trigger");
  await expect(trigger.locator(".ws-avatar")).toHaveText("🚀");

  await openSwitcher(page);
  await page.locator(".account-switcher__popover").getByRole("link", { name: "Invite members" }).click();
  await expect(page).toHaveURL(/\/settings\/members/);
  await expect(page.getByRole("heading", { name: "Members" })).toBeVisible();

  await page.goto(page.url().replace(/\/settings\/members.*$/, "/settings/workspace"));
  // Exact: the settings nav group is named "Workspace: <name>", which can contain "name".
  const name = page.getByLabel("Name", { exact: true });
  const iconButton = page.getByRole("button", { name: "Change workspace icon" });
  await iconButton.click();
  await page.getByRole("searchbox", { name: "Search emoji" }).press("Enter");
  await expect(iconButton).toHaveText(/\p{Extended_Pictographic}/u);
  const picked = (await iconButton.textContent()) ?? "";
  await name.fill("Renamed");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(trigger.locator(".ws-name")).toHaveText("Renamed");
  await expect(trigger.locator(".ws-avatar")).toHaveText(picked);

  await context.setOffline(true);
  await name.fill("Offline name");
  await expect(page.getByText("You're offline — this needs a connection")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect(page.getByText("Failed to fetch")).toHaveCount(0);
  await context.setOffline(false);
});

test("the account that was invited is preselected", async ({ page, context, browser }) => {
  const owner = await browser.newContext();
  const invitedEmail = uniqueEmail("g76-invited");
  let link: string;
  try {
    const ownerUser = await signIn(owner, { email: uniqueEmail("e76-o"), name: "Owner" });
    const ownerPage = await owner.newPage();
    await ownerPage.goto(home(ownerUser));
    await createSharedWorkspace(ownerPage, "Invites");
    const slug = new URL(ownerPage.url()).pathname.split("/")[4] ?? "";
    await ownerPage.goto(`/u/${ownerUser.accountIndex}/w/${slug}/settings/members`);
    await ownerPage.getByRole("button", { name: "Invite member" }).click();
    await ownerPage.getByRole("dialog").getByLabel(/email/i).first().fill(invitedEmail);
    await ownerPage.getByRole("button", { name: "Create invite" }).click();
    link = await ownerPage.getByTestId("invite-link").inputValue();
  } finally {
    await owner.close();
  }

  await signIn(context, { email: uniqueEmail("z76-first"), name: "First" });
  const invited = await signIn(context, { email: invitedEmail, name: "Invited" });
  await signIn(context, { email: uniqueEmail("z76-last"), name: "Last" });
  await page.goto(link);
  await expect(page.getByRole("combobox", { name: "Account" })).toHaveValue(String(invited.accountIndex));
});
