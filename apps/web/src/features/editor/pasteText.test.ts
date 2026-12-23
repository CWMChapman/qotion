// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { escapeLiterals, looksLikeMarkdown, splitPlainLines, withoutDeadImages } from "./pasteText.ts";

describe("pasted text", () => {
  it("reads literal-looking text as plain text", () => {
    for (const text of [
      "Use List<String> here",
      "<div>kept?</div>",
      "<unknown>",
      "__init__",
      "__init__ and src/*.ts, lib/*.ts",
      "snake_case_name and 2 * 3 * 4",
      "1999. A great year",
      "<alice@example.com> wrote:",
    ]) {
      expect(looksLikeMarkdown(text), text).toBe(false);
    }
  });

  it("still reads Markdown", () => {
    for (const text of ["# Head", "- a\n- b", "1. one", "**bold**", "a *b* c", "__bold words__", "[t](https://x.com)", "> q", "`x`"]) {
      expect(looksLikeMarkdown(text), text).toBe(true);
    }
  });

  it("escapes what is literal inside Markdown", () => {
    expect(escapeLiterals("# List<String> in __init__")).toBe("# List\\<String> in \\_\\_init\\_\\_");
    expect(escapeLiterals("- src/*.ts, lib/*.ts **b** *i*")).toBe("- src/\\*.ts, lib/\\*.ts **b** *i*");
    expect(escapeLiterals("1999. A year")).toBe("1999\\. A year");
    expect(escapeLiterals("`a<b>` <https://x.com/a_b>")).toBe("`a<b>` <https://x.com/a_b>");
    expect(escapeLiterals("```\n<a> __x__\n```")).toBe("```\n<a> __x__\n```");
  });

  it("keeps each plain line its own block, and Markdown blocks whole", () => {
    expect(splitPlainLines("See https://x.com\nsecond\nthird")).toBe("See https://x.com\n\nsecond\n\nthird");
    expect(splitPlainLines("- a\nafter")).toBe("- a\n\nafter");
    for (const kept of ["- a\n- b\n  more", "> a\n> b", "| a | b |\n| - | - |", "a | b\n--|--", "Title\n===", "```\na\nb\n```"]) {
      expect(splitPlainLines(kept), kept).toBe(kept);
    }
  });

  it("leaves hard-wrapped prose with blank-line paragraphs as written", () => {
    const wrapped = "A **bold** start that\nwraps here.\n\nSecond paragraph\nalso wrapped.";
    expect(splitPlainLines(wrapped)).toBe(wrapped);
    expect(splitPlainLines("a\n```\nx\n\ny\n```\nb\n")).toContain("a\n```");
    expect(splitPlainLines("one\n```\nx\n\ny\n```\ntwo\nthree")).toContain("two\n\nthree");
  });

  it("drops images that can never load and keeps their alt text", () => {
    const html = '<p>a</p><img src="file:///x.png" alt="shot"><img src="data:image/png;base64,iVB"><img src="https://x.com/i.png">';
    expect(withoutDeadImages(html)).toBe('<p>a</p>shot<img src="https://x.com/i.png">');
    expect(withoutDeadImages('<img src="https://x.com/i.png">')).toBeNull();
  });
});
