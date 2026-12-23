import { randomUUID } from "node:crypto";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { signIn, type SignedIn } from "../helpers/auth.ts";
import { uniqueEmail } from "../helpers/ids.ts";
import { seedMember } from "../helpers/seed.ts";

export const MOD = process.platform === "darwin" ? "Meta" : "Control";
const origin = (): string => new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;

export interface Team {
  a: SignedIn;
  emailB: string;
  slug: string;
  workspaceId: string;
}

export async function team(context: BrowserContext, prefix: string): Promise<Team> {
  const a = await signIn(context, { email: uniqueEmail(`${prefix}a`), name: "Alice Core" });
  const res = await context.request.post("/api/v1/workspaces", {
    headers: { Origin: origin(), "X-TN-Account": String(a.accountIndex), "X-TN-User": a.userId, "X-TN-Mutation-Id": randomUUID() },
    data: { name: `Core ${randomUUID().slice(0, 6)}` },
  });
  expect(res.ok()).toBe(true);
  const { workspace } = (await res.json()) as { workspace: { id: string; slug: string } };
  const emailB = uniqueEmail(`${prefix}b`);
  await seedMember(context.request, { workspaceSlug: workspace.slug, email: emailB, name: "Bob Core", role: "member" });
  return { a, emailB, slug: workspace.slug, workspaceId: workspace.id };
}

export const body = (page: Page) => page.locator(".page-body .bn-editor");

/** Clicks "New page in General", titles it, and puts the caret in the empty body. */
export async function newPage(page: Page, t: Team, title: string): Promise<string> {
  await page.goto(`/u/${t.a.accountIndex}/w/${t.slug}`);
  await page.getByRole("button", { name: "New page in General", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[^/?]+$/);
  const input = page.getByRole("textbox", { name: "Page title" });
  await expect(input).toBeFocused();
  await page.keyboard.type(title);
  await expect(body(page)).toHaveAttribute("contenteditable", "true");
  await body(page).locator(".bn-inline-content").first().click();
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

export async function openB(browser: Browser, t: Team, pageId: string): Promise<{ ctx: BrowserContext; page: Page; userId: string }> {
  const ctx = await browser.newContext();
  const b = await signIn(ctx, { email: t.emailB, name: "Bob Core" });
  const page = await ctx.newPage();
  await page.goto(`/u/${b.accountIndex}/w/${t.slug}/p/${pageId}`);
  await expect(body(page)).toBeVisible();
  return { ctx, page, userId: b.userId };
}

/** Block texts without the remote-cursor name labels that sit inside the blocks. */
export function blockTexts(page: Page): Promise<string[]> {
  return body(page)
    .locator(".bn-block-content")
    .evaluateAll((els) =>
      els.map((el) => {
        const copy = el.cloneNode(true) as Element;
        copy.querySelectorAll('[class*="collaboration-cursor"], [class*="collaboration-carets"], .ProseMirror-yjs-cursor').forEach((c) => c.remove());
        return (copy.textContent ?? "").replace(/\u2060[^\u2060]*\u2060/g, "").replace(/\u2060/g, "");
      }),
    );
}
