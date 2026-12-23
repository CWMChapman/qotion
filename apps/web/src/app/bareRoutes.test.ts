import { describe, expect, it } from "vitest";
import { isBareRoute } from "./bareRoutes.ts";

describe("isBareRoute", () => {
  it.each([
    ["account.sign-in", true],
    ["account.switch", true],
    ["oauth.consent", true],
    ["invite", true],
    ["invite-token", true],
    ["page", false],
    ["settings", false],
    ["home", false],
    ["workspace", false],
  ])("%s -> %s", (id, expected) => {
    expect(isBareRoute(id)).toBe(expected);
  });
});
