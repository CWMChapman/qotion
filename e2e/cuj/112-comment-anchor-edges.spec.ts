// CUJ-112: what happens to an inline comment's anchor under edits and how the
// highlight looks in every theme and accent.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import {
  addMember,
  bodyOf,
  closePopover,
  commentOn,
  commentsButton,
  headersOf,
  highlighted,
  highlights,
  newPage,
  newSpace,
  pagePathOf,
  panelOf,
  popoverOf,
  selectText,
  textRect,
  threadsOf,
  type Member,
} from "../helpers/commentFlows.ts";

test.use({ viewport: { width: 1920, height: 900 } });

const LINE = "alpha bravo charlie delta echo foxtrot";
const SHOTS = "test-results/comments/shots";
const SLOW = { timeout: 20_000 };

/** The caret at the end of the line holding `word`, then `back` characters to the left. */
async function caretAt(body: Locator, word: string, back = 0): Promise<void> {
  const page = body.page();
  const rect = await textRect(body, word);
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.keyboard.press("End");
  if (await popoverOf(page).count()) await closePopover(page);
  for (let i = 0; i < back; i++) await page.keyboard.press("ArrowLeft");
}

async function expectOrphanInPanel(page: Page, quote: string): Promise<void> {
  await commentsButton(page).click();
  await expect(panelOf(page).getByText("Text deleted")).toBeVisible();
  await expect(panelOf(page).locator(".comments-thread__quote--lost")).toHaveText(quote);
  await commentsButton(page).click();
  await expect(panelOf(page)).toHaveCount(0);
}

// The lowest user id heals first. Whether or not that is the one who undoes, the other sees it within seconds.
for (const undoer of ["lowest", "highest"] as const) {
  test(`CUJ-112: deleted text orphans the thread; undo by the ${undoer} user id brings it back, also after reload and elsewhere`, async ({ page, browser }) => {
    await undoRestores(page, browser, undoer);
  });
}

async function undoRestores(page: Page, browser: Browser, undoer: "lowest" | "highest"): Promise<void> {
  const space = await newSpace(page);
  const pageId = await newPage(space, [LINE]);
  const second = await addMember(browser, space, { name: "Wanda Watcher" });
  const [lower, higher] = [space.owner, second].sort((a, b) => (a.user.userId < b.user.userId ? -1 : 1)) as [Member, Member];
  const [actor, watcher] = undoer === "lowest" ? [lower, higher] : [higher, lower];
  await second.page.goto(pagePathOf(space, second, pageId));
  const page1 = actor.page;
  const body = bodyOf(page1);
  await commentOn(bodyOf(space.owner.page), { from: "charlie", to: "delta", expected: "charlie delta" }, "about two words");
  await expect.poll(() => highlighted(actor.page)).toBe("charlie delta");
  await expect.poll(() => highlighted(watcher.page)).toBe("charlie delta");

  await selectText(body, { from: "charlie", to: "delta", expected: "charlie delta" });
  await page1.keyboard.press("Backspace");
  await expect(highlights(page1)).toHaveCount(0);
  await expect(highlights(watcher.page)).toHaveCount(0);
  await expectOrphanInPanel(page1, "charlie delta");

  await body.focus();
  await page1.keyboard.press("ControlOrMeta+Z");
  await expect(body).toContainText("charlie delta");
  await expect.poll(() => highlighted(page1)).toBe("charlie delta");
  await expect.poll(() => highlighted(watcher.page), { timeout: 10_000 }).toBe("charlie delta");

  await page1.reload();
  await expect(bodyOf(page1)).toContainText("charlie delta");
  await expect.poll(() => highlighted(page1), SLOW).toBe("charlie delta");
  await second.context.close();
}

test("CUJ-112: a deleted word does not move its comment to the same word elsewhere", async ({ page }) => {
  const space = await newSpace(page);
  await newPage(space, ["echo one", "something else entirely", "echo two"]);
  const body = bodyOf(page);
  await commentOn(body, "echo", "the first echo");
  await selectText(body, "echo");
  await page.keyboard.press("Backspace");
  await expect(highlights(page)).toHaveCount(0);
  await expectOrphanInPanel(page, "echo");
  await page.reload();
  await expect(bodyOf(page)).toContainText("echo two");
  await expectOrphanInPanel(page, "echo");
  await expect(highlights(page)).toHaveCount(0);
});

test("CUJ-112: overlapping ranges nest, and a click lists the shortest first", async ({ page }) => {
  const space = await newSpace(page);
  const pageId = await newPage(space, [LINE]);
  const body = bodyOf(page);
  await commentOn(body, { from: "bravo", to: "delta", expected: "bravo charlie delta" }, "the long one");
  // The second selection starts inside the first highlight.
  await commentOn(body, "charlie", "the short one");
  const nested = body.locator(".comment-range .comment-range", { hasText: "charlie" });
  await expect(nested).toHaveText("charlie");
  const ids = await nested.evaluate((inner) => [
    inner.getAttribute("data-thread-ids"),
    inner.parentElement?.closest(".comment-range")?.getAttribute("data-thread-ids"),
  ]);
  expect(new Set(ids).size).toBe(2);
  expect((await threadsOf(space.owner, pageId)).length).toBe(2);

  await nested.click();
  const threads = popoverOf(page).getByRole("region", { name: "Comment thread" });
  await expect(threads).toHaveCount(2);
  await expect(threads.nth(0)).toContainText("the short one");
  await expect(threads.nth(1)).toContainText("the long one");
});

test("CUJ-112: a selection across two blocks is one thread highlighted in both", async ({ page }) => {
  const space = await newSpace(page);
  const pageId = await newPage(space, ["first block words", "second block words"]);
  const body = bodyOf(page);
  await selectText(body, { from: "words", to: "second", expected: "words second" });
  await page.locator(".selection-toolbar__comment").click();
  await page.getByTestId("inline-composer").getByRole("textbox", { name: "Add a comment" }).fill("spans both");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(popoverOf(page)).toContainText("spans both");
  await closePopover(page);
  expect((await threadsOf(space.owner, pageId)).map((t) => t.anchor?.kind)).toEqual(["range"]);
  await expect(highlights(page)).toHaveText(["words", "second"]);
  const ids = await highlights(page).evaluateAll((marks) => marks.map((mark) => mark.getAttribute("data-thread-ids")));
  expect(new Set(ids).size).toBe(1);
});

test("CUJ-112: a range split by Enter stays whole after reload", async ({ page }) => {
  const space = await newSpace(page);
  await newPage(space, [LINE]);
  const body = bodyOf(page);
  await commentOn(body, { from: "bravo", to: "delta", expected: "bravo charlie delta" }, "three words");
  await caretAt(body, "alpha", "delta echo foxtrot".length);
  await page.keyboard.press("Enter");
  await expect(body.locator(".bn-inline-content")).toHaveText(["alpha bravo charlie ", "delta echo foxtrot"]);
  await expect.poll(() => highlighted(page), SLOW).toBe("bravo charlie delta");
  await page.reload();
  await expect(bodyOf(page)).toContainText("delta echo foxtrot");
  await expect.poll(() => highlighted(page), SLOW).toBe("bravo charlie delta");
});

test("CUJ-112: a cut paragraph pasted elsewhere keeps its highlight", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const space = await newSpace(page);
  await newPage(space, ["intro line", "movable sentence of words", "outro line"]);
  const body = bodyOf(page);
  await commentOn(body, { from: "movable sentence of words" }, "travels with the text");
  await selectText(body, "movable sentence of words");
  await page.keyboard.press("ControlOrMeta+X");
  await expect(body).not.toContainText("movable");
  await expect(highlights(page)).toHaveCount(0);
  await caretAt(body, "outro line");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+V");
  await expect(body.locator(".bn-inline-content").nth(3)).toHaveText("movable sentence of words");
  await expect.poll(() => highlighted(page), SLOW).toBe("movable sentence of words");
  await expect(body.locator(".bn-inline-content").nth(3).locator(".comment-range")).toHaveCount(1);
  await page.reload();
  await expect.poll(() => highlighted(page), SLOW).toBe("movable sentence of words");
});

test("CUJ-112: two people typing before the range leave it on the same words", async ({ page, browser }) => {
  const space = await newSpace(page);
  const pageId = await newPage(space, [LINE]);
  const body = bodyOf(page);
  await commentOn(body, "delta", "stay here");
  const other = await addMember(browser, space, { name: "Tom Typist" });
  await other.page.goto(pagePathOf(space, other, pageId));
  await expect.poll(() => highlighted(other.page)).toBe("delta");

  const startOfLine = async (at: Page): Promise<void> => {
    const rect = await textRect(bodyOf(at), "alpha");
    await at.mouse.click(rect.x + 2, rect.y + rect.height / 2);
    await at.keyboard.press("Home");
  };
  await startOfLine(page);
  await startOfLine(other.page);
  await Promise.all([
    page.keyboard.type("owner words here ", { delay: 25 }),
    other.page.keyboard.type("typist adds too ", { delay: 25 }),
  ]);
  for (const at of [page, other.page]) {
    await expect(bodyOf(at)).toContainText("bravo charlie");
    await expect.poll(() => highlighted(at)).toBe("delta");
  }
  await other.context.close();
});

interface Paint {
  alpha: number;
  hue: number;
  line: string;
  lineHue: number;
  lineWidth: string;
  background: string;
}

/** The computed paint of every highlight segment. */
function paints(marks: Locator): Promise<Paint[]> {
  return marks.evaluateAll((elements) =>
    elements.map((element) => {
      const read = (value: string) => {
        const [r = 0, g = 0, b = 0, a = 1] = (value.match(/[\d.]+/g) ?? []).map(Number);
        const max = Math.max(r, g, b);
        const delta = max - Math.min(r, g, b);
        let sector = 0;
        if (delta > 0 && max === r) sector = (((g - b) / delta) % 6 + 6) % 6;
        else if (delta > 0 && max === g) sector = (b - r) / delta + 2;
        else if (delta > 0) sector = (r - g) / delta + 4;
        return { alpha: a, hue: sector * 60 };
      };
      const style = getComputedStyle(element);
      const back = read(style.backgroundColor);
      return {
        alpha: back.alpha,
        hue: back.hue,
        line: style.borderBottomColor,
        lineHue: read(style.borderBottomColor).hue,
        lineWidth: style.borderBottomWidth,
        background: style.backgroundColor,
      };
    }),
  );
}

/** The persisted preference (what Settings writes). */
async function saveTheme(who: Member, theme: Record<string, unknown>): Promise<void> {
  const res = await who.context.request.put("/api/v1/me/prefs", { headers: headersOf(who.user), data: { theme } });
  expect(res.ok()).toBe(true);
}

const ACCENTS = ["blue", "neutral", "teal", "green", "purple", "orange", "rose"] as const;

test("CUJ-112: the highlight is yellow in both themes and every accent", async ({ page }) => {
  test.slow();
  const space = await newSpace(page);
  await newPage(space, [LINE]);
  await commentOn(bodyOf(page), "charlie", "yellow");
  const root = page.locator("html");
  for (const theme of ["light", "dark"] as const) {
    const seen = new Set<string>();
    for (const accent of ACCENTS) {
      await saveTheme(space.owner, { v: 1, mode: theme, accent, level: "l1", accentRev: 2 });
      await page.reload();
      await expect.poll(() => highlighted(page), SLOW).toBe("charlie");
      await expect(root).toHaveAttribute("data-theme", theme);
      await expect(root).toHaveAttribute("data-accent", accent);
      await page.mouse.move(1, 1);
      const [paint] = await paints(highlights(page));
      expect(paint!.alpha).toBeGreaterThan(0);
      for (const hue of [paint!.hue, paint!.lineHue]) {
        expect(hue).toBeGreaterThanOrEqual(40);
        expect(hue).toBeLessThanOrEqual(60);
      }
      expect(paint!.lineWidth).toBe("2px");
      seen.add(`${paint!.background} ${paint!.line}`);
    }
    expect([...seen]).toHaveLength(1);
    await page.screenshot({ path: `${SHOTS}/highlight-${theme}.png` });
  }
});

test("CUJ-112: draft, hover, active and resolved states", async ({ page }) => {
  const space = await newSpace(page);
  await newPage(space, ["first block words", "second block words"]);
  const body = bodyOf(page);
  const draft = body.locator(".comment-range--draft");

  await selectText(body, "block");
  await page.locator(".selection-toolbar__comment").click();
  await expect(draft).toHaveText("block");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("inline-composer")).toHaveCount(0);
  await expect(body.locator(".comment-range")).toHaveCount(0);

  await selectText(body, { from: "words", to: "second", expected: "words second" });
  await page.locator(".selection-toolbar__comment").click();
  await expect(draft).toHaveText(["words", "second"]);
  await page.getByTestId("inline-composer").getByRole("textbox", { name: "Add a comment" }).fill("both");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(popoverOf(page)).toContainText("both");
  await expect(draft).toHaveCount(0);
  await closePopover(page);

  await page.mouse.move(1, 1);
  const marks = highlights(page);
  await expect(marks).toHaveCount(2);
  const resting = await paints(marks);
  await marks.first().hover();
  await expect(body.locator(".comment-range--hover")).toHaveCount(2);
  for (const [i, paint] of (await paints(marks)).entries()) expect(paint.alpha).toBeGreaterThan(resting[i]!.alpha);
  await page.mouse.move(1, 1);
  await expect(body.locator(".comment-range--hover")).toHaveCount(0);

  await marks.first().click();
  await expect(popoverOf(page)).toContainText("both");
  await expect(body.locator(".comment-range--active")).toHaveCount(2);
  const id = (await marks.first().getAttribute("data-thread-ids"))!;
  await popoverOf(page).getByRole("button", { name: "Resolve thread" }).click();
  await expect(body.locator(`.comment-range[data-thread-ids*="${id}"], .comment-block[data-thread-ids*="${id}"]`)).toHaveCount(0);
});
