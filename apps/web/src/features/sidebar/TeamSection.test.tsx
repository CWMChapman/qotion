// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageId, TeamId, type TeamRef } from "@tn/core/contracts";
import { setupDom } from "../../test/dom.ts";
import { DragProvider } from "./dragContext.tsx";
import { sidebarSelectors } from "./store.ts";
import { TeamSection } from "./TeamSection.tsx";

setupDom();

const team = (kind: "personal" | "team", name: string): TeamRef => ({
  id: TeamId.parse("01950000-0000-7000-8000-000000000030"),
  name,
  visibility: "private",
  kind,
});

function renderSection(value: TeamRef): HTMLElement {
  return render(
    <DragProvider>
      <TeamSection team={value} onNavigate={() => undefined} onMove={() => undefined} />
    </DragProvider>,
  ).container;
}

describe("TeamSection", () => {
  it("renders Private as a section label with '+', no avatar and no menu", () => {
    const container = renderSection(team("personal", "Private"));
    expect(container.querySelector(".team-icon")).toBeNull();
    expect(screen.getByRole("button", { name: "Collapse Private" }).textContent).toBe("Private");
    expect(screen.getByRole("button", { name: "New page in Private" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Actions for Private" })).toBeNull();
  });

  it("gives a teamspace an avatar and a '…' menu", () => {
    const container = renderSection(team("team", "General"));
    expect(container.querySelector(".team-icon")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Actions for General" })).toBeTruthy();
  });

  it.each(["personal", "team"] as const)("says an empty %s section has no pages", (kind) => {
    const container = renderSection(team(kind, "General"));
    expect(container.querySelector(".sb-children .sb-empty")?.textContent).toBe("No pages inside");
  });

  it("drops the empty line once the section has a page", () => {
    const value = team("team", "General");
    const spy = vi.spyOn(sidebarSelectors, "childrenOf").mockReturnValue([PageId.parse("01950000-0000-7000-8000-000000000031")]);
    const container = renderSection(value);
    expect(container.querySelector(".sb-empty")).toBeNull();
    spy.mockRestore();
  });

  it("on a phone, a tap on the name toggles the section and '+' does not collapse it", () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = (media) => Object.assign(matchMedia(media), { matches: media === "(max-width: 768px)" });
    window.history.replaceState(null, "", "/u/0/w/x");
    const container = renderSection(team("team", "General"));
    fireEvent.click(screen.getByRole("button", { name: "New page in General" }));
    expect(container.querySelector(".sb-children")).not.toBeNull();
    fireEvent.click(container.querySelector(".sb-text")!);
    expect(container.querySelector(".sb-children")).toBeNull();
    window.matchMedia = matchMedia;
  });

  it.each(["Rename teamspace", "Teamspace settings"])("'%s' opens the Teamspaces settings tab", (item) => {
    window.history.replaceState(null, "", "/u/0/w/x");
    renderSection(team("team", "General"));
    fireEvent.click(screen.getByRole("button", { name: "Actions for General" }));
    fireEvent.click(screen.getByRole("menuitem", { name: item }));
    expect(window.location.pathname).toBe("/u/0/w/x/settings/teams");
  });
});
