// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeSettings, isSettingsRoute, settingsReturn } from "./settingsReturn.ts";

const ada = { n: "0", slug: "ada" };

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/u/0/w/ada/settings/members");
});

describe("settingsReturn", () => {
  it("remembers the last non-settings location with its query", () => {
    settingsReturn.remember("/u/0/w/ada/p/1?v=2");
    settingsReturn.remember("/u/0/w/ada/settings/teams");
    settingsReturn.remember("/invite/abc");
    expect(settingsReturn.read(ada)).toBe("/u/0/w/ada/p/1?v=2");
  });

  it("ignores another workspace's location and unreadable storage", () => {
    settingsReturn.remember("/u/0/w/other/p/1");
    expect(settingsReturn.read(ada)).toBeNull();
    window.sessionStorage.setItem("tn:v1:settings-return", "{nope");
    expect(settingsReturn.read(ada)).toBeNull();
  });

  it("closes to the remembered location, else Home, when nothing in the app is behind", () => {
    closeSettings();
    expect(window.location.pathname).toBe("/u/0/w/ada");
    window.history.replaceState(null, "", "/u/0/w/ada/settings/members");
    settingsReturn.remember("/u/0/w/ada/p/9");
    closeSettings();
    expect(window.location.pathname).toBe("/u/0/w/ada/p/9");
  });

  it("goes back when there is an in-app entry behind", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    window.sessionStorage.setItem("tn:v1:nav-depth", JSON.stringify({ v: 1, current: 1, byKey: {} }));
    closeSettings();
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });

  it("knows a settings route", () => {
    expect(isSettingsRoute("/u/0/w/ada/settings")).toBe(true);
    expect(isSettingsRoute("/u/0/w/ada/p/settings")).toBe(false);
  });
});
