import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

const TEAM = "Open Room";

const section = (page: Page) => page.locator(".sb-team-section", { hasText: TEAM });

/** Resolves once the tab's live socket has caught up, so later changes are pushed to it. */
function socketReady(page: Page): Promise<void> {
  return new Promise((resolve) => {
    page.on("websocket", (ws) => {
      ws.on("framereceived", ({ payload }) => {
        if (String(payload).includes('"caught_up"')) resolve();
      });
    });
  });
}

async function createOpenTeamWithPage(page: Page): Promise<string> {
  await page.locator(".sb-teamspaces-header").hover();
  await page.getByRole("button", { name: "New team", exact: true }).click();
  await page.getByLabel("Name").fill(TEAM);
  await page.getByLabel("Visibility").selectOption("open");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await section(page).locator(".sb-team").hover();
  await page.getByRole("button", { name: `New page in ${TEAM}`, exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+$/);
  return new URL(page.url()).pathname.split("/").at(-1) ?? "";
}

test.describe("CUJ-142 leave and join a teamspace", () => {
  test("an open teamspace leaves the sidebar on Leave and comes back on Join", async ({ context, page, browser }) => {
    const owner = await signIn(context, { email: uniqueEmail("e142-o"), name: "Owner" });
    // A personal workspace takes no members, so the owner makes a shared one.
    const created = await context.request.post("/api/v1/workspaces", {
      headers: {
        Origin: new URL(test.info().project.use.baseURL ?? "").origin,
        "X-TN-Account": String(owner.accountIndex),
        "X-TN-User": owner.userId,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data: { name: "Leave Co" },
    });
    expect(created.ok()).toBe(true);
    const { slug } = ((await created.json()) as { workspace: { slug: string } }).workspace;
    await page.goto(`/u/${owner.accountIndex}/w/${slug}`);
    const second = await context.newPage();
    const secondReady = socketReady(second);
    await second.goto(`/u/${owner.accountIndex}/w/${slug}`);
    await expect(second.locator(".sb-team-section", { hasText: "General" })).toBeVisible();
    await secondReady;
    const pageId = await createOpenTeamWithPage(page);
    // A second tab shows the new teamspace and its page without reload.
    await expect(section(second).locator(`a[href$="/p/${pageId}"]`)).toBeVisible();

    const other = await browser.newContext();
    try {
      const email = uniqueEmail("e142-m");
      await seedMember(other.request, { workspaceSlug: slug, email, name: "Member", role: "member" });
      const member = await signIn(other, { email, name: "Member" });
      const tab = await other.newPage();
      const base = `/u/${member.accountIndex}/w/${slug}`;
      const pageLink = section(tab).locator(`a[href$="/p/${pageId}"]`);
      const join = async (): Promise<void> => {
        const ready = socketReady(tab);
        await tab.goto(`${base}/settings/teams`);
        await ready;
        const row = tab.locator(".team-row", { hasText: TEAM });
        await row.getByRole("button", { name: "Join", exact: true }).click();
        await expect(row.getByRole("button", { name: "Join", exact: true })).toHaveCount(0);
        // Settings is a modal over the sidebar.
        await tab.getByRole("button", { name: "Close settings" }).click();
        await expect(section(tab)).toBeVisible();
        await expect(pageLink).toBeVisible();
      };

      await tab.goto(base);
      await expect(tab.locator(".sb-teamspaces-header")).toBeVisible();
      await expect(tab.locator(".sb-team-section", { hasText: "General" })).toBeVisible();
      await expect(section(tab)).toHaveCount(0);

      await join();
      await section(tab).locator(".sb-team").hover();
      await tab.getByRole("button", { name: `Actions for ${TEAM}` }).click();
      await tab.getByRole("menuitem", { name: "Leave teamspace" }).click();
      await tab.getByRole("dialog").getByRole("button", { name: "Leave", exact: true }).click();
      await expect(section(tab)).toHaveCount(0);
      await tab.reload();
      await expect(tab.locator(".sb-team-section", { hasText: "General" })).toBeVisible();
      await expect(section(tab)).toHaveCount(0);

      await join();
    } finally {
      await other.close();
    }
  });
});
