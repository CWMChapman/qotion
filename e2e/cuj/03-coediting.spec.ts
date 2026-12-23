import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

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

async function renameInSidebar(page: Page, currentTitle: string, nextTitle: string): Promise<void> {
  const sidebar = page.getByRole("navigation", { name: "Sidebar" });
  const link = sidebar.getByRole("link", { name: currentTitle });
  await expect(link).toBeVisible();
  await link.locator(".sb-text").dblclick();
  const input = page.getByRole("textbox", { name: "Rename page" });
  await expect(input).toBeVisible();
  await input.fill(nextTitle);
  await input.press("Enter");
  await expect(sidebar.getByRole("link", { name: nextTitle })).toBeVisible();
}

test.describe("CUJ-3 co-editing + live sidebar", () => {
  test("syncs editor text, server-stamped presence, live sidebar renames, and offline replay", async ({
    page,
    context,
    browser,
  }) => {
    const errorsA = collectErrors(page);
    const suffix = uniqueSuffix();
    const sharedTitle = `Shared ${suffix}`;
    const renamedOnce = `Renamed ${suffix}`;
    const renamedTwice = `Replayed ${suffix}`;
    const nameA = "Alice Tester";
    const emailB = uniqueEmail("cuj3b");

    // 1. A signs in; A creates a team workspace; seedMember(B into A's workspace); B signs in.
    const a = await signIn(context, { email: uniqueEmail("cuj3a"), name: nameA });
    const teamWs = await createTeamWorkspace(context, a, `Coedit ${suffix}`);
    await seedMember(context.request, {
      workspaceSlug: teamWs.slug,
      email: emailB,
      name: "Bob Tester",
      role: "member",
    });

    const ctxB = await browser.newContext();
    try {
      const b = await signIn(ctxB, { email: emailB, name: "Bob Tester" });
      const pageB = await ctxB.newPage();
      const errorsB = collectErrors(pageB);

      await page.goto(`/u/${a.accountIndex}/w/${teamWs.slug}`);
      await pageB.goto(`/u/${b.accountIndex}/w/${teamWs.slug}`);

      const sidebarA = page.getByRole("navigation", { name: "Sidebar" });
      const sidebarB = pageB.getByRole("navigation", { name: "Sidebar" });
      await expect(sidebarA).toBeVisible();
      await expect(sidebarB).toBeVisible();

      // 2. A creates page "Shared <rand>"; B opens it from its sidebar (arrives live via /ws).
      await sidebarA.getByRole("button", { name: "New page in General", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/u/${a.accountIndex}/w/${teamWs.slug}/p/`));

      const titleInputA = page.getByRole("textbox", { name: "Page title" });
      await expect(titleInputA).toBeVisible();
      await titleInputA.fill(sharedTitle);

      const bLink = sidebarB.getByRole("link", { name: sharedTitle });
      await expect(bLink).toBeVisible();
      await bLink.click();
      await expect(pageB).toHaveURL(new RegExp(`/u/${b.accountIndex}/w/${teamWs.slug}/p/`));

      // 3. A types "hello from A" -> B sees text and A's avatar + server-stamped name in presence bar.
      const editorA = page.locator(".page-body .bn-editor");
      const editorB = pageB.locator(".page-body .bn-editor");
      await expect(editorA).toBeVisible();
      await expect(editorB).toBeVisible();

      await editorA.click();
      await page.keyboard.type("hello from A");
      await expect(editorB).toContainText("hello from A");

      const presenceB = pageB.getByRole("list", { name: "People on this page" });
      const avatarA = presenceB.locator(`.presence-avatar[title="${nameA}"]`);
      await expect(avatarA).toBeVisible();
      await expect(avatarA).toHaveText("A");

      // 4. A renames page in sidebar -> B's sidebar shows new title without reload.
      await renameInSidebar(page, sharedTitle, renamedOnce);
      await expect(sidebarB.getByRole("link", { name: renamedOnce })).toBeVisible();

      // Clear any console errors before intentionally taking B offline.
      expect(errorsB).toEqual([]);

      // 5. Edge: B goes offline; A renames again; B comes back online -> B's sidebar replays via hello{since}.
      await ctxB.setOffline(true);
      await renameInSidebar(page, renamedOnce, renamedTwice);
      await ctxB.setOffline(false);

      await expect(sidebarB.getByRole("link", { name: renamedTwice })).toBeVisible({ timeout: 15_000 });
      expect(errorsA).toEqual([]);
    } finally {
      await ctxB.close();
    }
  });
});
