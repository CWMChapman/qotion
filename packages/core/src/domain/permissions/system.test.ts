import { describe, expect, it } from "vitest";
import { AGENT_ACCESS } from "./actions.ts";
import { SYSTEM_ALLOWED, isSystemAllowed, type Action } from "./index.ts";

const ACTIONS = Object.keys(AGENT_ACCESS) as Action[];

describe("isSystemAllowed", () => {
  it("allows exactly page.trash and page.restore", () => {
    expect(SYSTEM_ALLOWED).toEqual(["page.trash", "page.restore"]);
  });

  it.each(ACTIONS)("%s -> only trash and restore", (action) => {
    expect(isSystemAllowed(action)).toBe(action === "page.trash" || action === "page.restore");
  });

  it.each(ACTIONS.filter((action) => action.startsWith("page.") && !SYSTEM_ALLOWED.some((a) => a === action)))(
    "denies %s (every other page action)",
    (action) => {
      expect(isSystemAllowed(action)).toBe(false);
    },
  );

  it("never allows page.delete_forever", () => {
    expect(isSystemAllowed("page.delete_forever")).toBe(false);
  });

  it.each(["toString", "constructor", "page.bogus", ""])("denies unknown action %j", (action) => {
    expect(isSystemAllowed(action as Action)).toBe(false);
  });
});
