// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from "vitest";
import { settingsReturn } from "../features/settings/settingsReturn.ts";
import { contentLocation } from "./useSettingsBackground.ts";

const BASE = "/u/0/w/acme";
const settings = { pathname: `${BASE}/settings/members`, search: "" };
const home = { pathname: BASE, search: "" };

beforeEach(() => window.sessionStorage.clear());

describe("contentLocation", () => {
  test("under the modal shows the page Settings was opened from, with its query", () => {
    settingsReturn.remember(`${BASE}/p/abc?peek=row`);
    expect(contentLocation(settings, true)).toEqual({ pathname: `${BASE}/p/abc`, search: "?peek=row" });
  });

  test("falls back to Home for nothing stored, an unmatched route or a bare one", () => {
    expect(contentLocation(settings, true)).toEqual(home);
    for (const stored of [`${BASE}/no/such/route`, "/sign-in"]) {
      window.sessionStorage.clear();
      settingsReturn.remember(stored);
      expect(contentLocation(settings, true)).toEqual(home);
    }
  });

  test("without the modal (mobile) passes the location through", () => {
    settingsReturn.remember(`${BASE}/p/abc`);
    expect(contentLocation(settings, false)).toBe(settings);
  });

  test("ignores a page remembered in another workspace", () => {
    settingsReturn.remember("/u/0/w/other/p/abc");
    expect(contentLocation(settings, true)).toEqual(home);
  });
});
