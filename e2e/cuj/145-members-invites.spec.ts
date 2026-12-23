import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";

async function openSettingsTab(page: Page, tab: string): Promise<void> {
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  if (!(await sections.isVisible())) await page.getByRole("navigation", { name: "Sidebar" }).getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: tab, exact: true }).click();
}

async function invite(page: Page, email: string): Promise<void> {
  await page.getByRole("button", { name: "Invite member" }).click();
  await page.getByLabel("Email (optional)").fill(email);
  await page.getByRole("button", { name: "Create invite" }).click();
}

test("members and invitations: owner lock, one invite per email, teamspace tile", async ({ page, context }) => {
  const ownerEmail = uniqueEmail("cuj145");
  const owner = await signIn(context, { email: ownerEmail, name: "Ada" });
  await page.goto(`/u/${owner.accountIndex}/w/${owner.slug}`);

  await openSettingsTab(page, "Members");
  const main = page.locator(".settings-pane");
  await expect(main.getByText(ownerEmail)).toBeVisible();
  await expect(main.locator("select")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Leave workspace" })).toHaveCount(0);

  await main.getByRole("button", { name: "Create workspace", exact: true }).click();
  await page.getByLabel("Workspace name").fill("Acme");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("button", { name: /Acme/ })).toBeVisible();

  await openSettingsTab(page, "Members");
  await expect(main.getByRole("button", { name: "Leave workspace" })).toBeDisabled();

  await invite(page, ownerEmail);
  await expect(page.getByRole("alert").filter({ hasText: `${ownerEmail} is already a member` })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  const guest = uniqueEmail("cuj145-guest");
  const rows = page.getByRole("region", { name: "Pending invitations" }).getByRole("listitem");
  await invite(page, guest);
  const link = await page.getByTestId("invite-link").inputValue();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(rows).toHaveCount(1);
  await invite(page, guest.toUpperCase());
  await expect(page.getByTestId("invite-link")).toHaveValue(link);
  await expect(page.getByText("Already invited — copy the link")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(rows).toHaveCount(1);

  await openSettingsTab(page, "Teamspaces");
  await page.getByRole("button", { name: "New teamspace" }).click();
  await page.getByLabel("Name").fill("marketing");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator(".team-dialog__card")).toHaveCount(0);
  await page.reload();
  const row = main.getByRole("listitem").filter({ hasText: "marketing" });
  await expect(row.getByText("1 member · Open")).toBeVisible();
  const sidebarIcon = page
    .getByRole("navigation", { name: "Sidebar" })
    .locator(".sb-team")
    .filter({ has: page.getByRole("button", { name: /^(Expand|Collapse) marketing$/ }) })
    .locator(".team-icon");
  await expect(sidebarIcon).toHaveText(/\S/);
  await expect(row.locator(".team-row__icon")).toHaveText((await sidebarIcon.textContent()) ?? "");
});
