import { describe, expect, it } from "vitest";
import { settingsGroups, settingsTabs } from "./tabs.ts";
import settingsViewSource from "./SettingsView.tsx?raw";

describe("settingsTabs", () => {
  it("has unique ids and My account first", () => {
    const ids = settingsTabs.map((tab) => tab.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe("account");
  });

  it("lists the sections group by group, with the ids the URLs use", () => {
    expect(settingsGroups.map((group) => group.label)).toEqual(["Account", "Workspace", "Integrations"]);
    expect(settingsGroups.map((group) => settingsTabs.filter((tab) => tab.group === group.id).map((tab) => tab.id))).toEqual([
      ["account", "appearance", "notifications"],
      ["workspace", "members", "teams"],
      ["connections", "api-tokens"],
    ]);
  });

  it("every tab renders through a function", () => {
    for (const tab of settingsTabs) {
      expect(typeof tab.render).toBe("function");
    }
  });

  it("SettingsView takes its tab list from settingsTabs", () => {
    expect(settingsViewSource).toContain("settingsTabs");
    expect(settingsViewSource).not.toMatch(/\{\s*id:\s*"appearance"/);
  });
});
