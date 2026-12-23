// eslint-disable-next-line no-restricted-imports -- test only: the CSS source can only be read from disk
import { readdirSync, readFileSync } from "node:fs";
// eslint-disable-next-line no-restricted-imports -- test only: resolves the stylesheet the app loads
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// Read from disk: vitest empties imported CSS, `?raw` included.
const SRC = new URL("../src/", import.meta.url);
const CSS_FILES = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".css"))
  .map((path) => readFileSync(new URL(path, SRC), "utf8"));

/** Set on elements from TSX, not from a sheet. */
const SET_FROM_CODE = ["--database-view-name"];
/** The editor's palette comes from BlockNote's own sheet, loaded with the editor. */
const BLOCKNOTE_CSS = readFileSync(createRequire(import.meta.url).resolve("@blocknote/react/style.css"), "utf8");
const FROM_BLOCKNOTE = Array.from(BLOCKNOTE_CSS.matchAll(/(--bn-colors-highlights-[\w-]+)\s*:/g), (m) => m[1]);

/** Custom properties used without a fallback and declared in none of the sheets. */
function undefinedVars(sheets: readonly string[]): string[] {
  const css = sheets.join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const declared = new Set([...SET_FROM_CODE, ...FROM_BLOCKNOTE, ...Array.from(css.matchAll(/(--[\w-]+)\s*:/g), (m) => m[1])]);
  const used = Array.from(css.matchAll(/var\(\s*(--[\w-]+)\s*\)/g), (m) => m[1] ?? "");
  return [...new Set(used.filter((name) => !declared.has(name)))];
}

describe("CSS custom properties", () => {
  it("reports a var that nothing declares, unless it has a fallback", () => {
    expect(undefinedVars([":root { --a: red; }", "b { color: var(--a); top: var(--gone); left: var(--x, 0); }"])).toEqual(["--gone"]);
  });

  it("every var() in the app's CSS is declared somewhere", () => {
    const sheets = CSS_FILES;
    expect(sheets.join("").length).toBeGreaterThan(10_000);
    expect(undefinedVars(sheets)).toEqual([]);
  });
});
