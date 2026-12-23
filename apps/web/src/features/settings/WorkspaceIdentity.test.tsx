// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { SettingsNavGroups } from "./SettingsNavGroups.tsx";
import { WorkspaceIdentity } from "./WorkspaceIdentity.tsx";

setupDom();

const state = vi.hoisted(() => ({ workspace: null as { workspace: { name: string; icon: string | null } } | null }));

vi.mock("../account/index.ts", () => ({
  useAccountStore: (select: (s: typeof state) => unknown) => select(state),
}));
vi.mock("./tabs.ts", () => ({
  settingsGroups: [{ id: "workspace", label: "Workspace" }],
  settingsTabs: [],
}));

describe("workspace identity in settings", () => {
  beforeEach(() => {
    state.workspace = { workspace: { name: "Acme Design", icon: null } };
  });

  it("shows the initial without an icon, and follows a rename or switch", () => {
    const { rerender, container } = render(<WorkspaceIdentity place="page" />);
    expect(screen.getByTitle("Acme Design").textContent).toBe("AAcme Design");

    state.workspace = { workspace: { name: "Beta", icon: "🚀" } };
    rerender(<WorkspaceIdentity place="nav" />);
    expect(screen.getByTitle("Beta").textContent).toBe("🚀Beta");
    expect(container.textContent).not.toContain("Acme");
  });

  it("heads the nav's Workspace group, and falls back to the plain label with no workspace", () => {
    const { rerender } = render(<SettingsNavGroups link={() => <a key="x">x</a>} />);
    expect(screen.getByRole("group", { name: "Workspace: Acme Design" }).textContent).toContain("Acme Design");

    state.workspace = null;
    rerender(<SettingsNavGroups link={() => <a key="y">y</a>} />);
    expect(screen.getByRole("group", { name: "Workspace" }).textContent).toBe("Workspace");
  });
});
