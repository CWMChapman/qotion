import { describe, expect, it } from "vitest";
import { barActions, normalizeUrl, type BarState } from "./mobileBarActions.ts";

const base: BarState = { hasSelection: false, canTurn: true, canIndent: true, canOutdent: false, canComment: true, activeStyles: [] };

describe("barActions", () => {
  it("puts the format buttons first only with a selection", () => {
    expect(barActions(base)[0]?.id).toBe("insert");
    const selected = barActions({ ...base, hasSelection: true, activeStyles: ["bold"] });
    expect(selected.slice(0, 6).map((a) => a.id)).toEqual(["bold", "italic", "underline", "strike", "code", "link"]);
    expect(selected.find((a) => a.id === "bold")?.pressed).toBe(true);
    expect(selected.find((a) => a.id === "italic")?.pressed).toBe(false);
  });

  it("disables what cannot nest and hides Comment without a handler", () => {
    const actions = barActions({ ...base, canComment: false });
    expect(actions.find((a) => a.id === "outdent")?.disabled).toBe(true);
    expect(actions.find((a) => a.id === "indent")?.disabled).toBe(false);
    expect(actions.map((a) => a.id)).not.toContain("comment");
  });

  it("offers Turn into next to Insert, off where nothing can be converted", () => {
    expect(barActions(base).slice(0, 2).map((a) => a.id)).toEqual(["insert", "turnInto"]);
    expect(barActions({ ...base, canTurn: false }).find((a) => a.id === "turnInto")?.disabled).toBe(true);
  });
});

describe("normalizeUrl", () => {
  it.each([
    ["example.org/a", "https://example.org/a"],
    ["localhost:3000", "https://localhost:3000"],
    [" https://example.org ", "https://example.org"],
    ["mailto:a@example.org", "mailto:a@example.org"],
    ["/u/0/w/x/p/y", "/u/0/w/x/p/y"],
    ["", ""],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeUrl(input)).toBe(expected);
  });
});
