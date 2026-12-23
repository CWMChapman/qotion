// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { UserId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { configureApi } from "../../common/api/index.ts";
import { useLocation } from "../../common/routing/index.ts";
import { AccountGate } from "./AccountGate.tsx";
import { accountStore } from "./store.ts";

setupDom();

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AccountGate", () => {
  it("a load error shows 'Could not load' with a retry instead of a blank screen", async () => {
    configureApi({ fetch: async () => Promise.reject(new TypeError("offline")) });
    vi.spyOn(accountStore.actions, "enterWorkspace").mockImplementation(async () => undefined);
    await accountStore.actions.boot();
    expect(accountStore.getState().status).toBe("error");

    render(
      <AccountGate n="0" slug="x">
        <p>child</p>
      </AccountGate>,
    );

    expect(screen.getByRole("heading").textContent).toMatch(/could not load/i);
    expect(screen.getByRole("alert").textContent).toBe("offline");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("child")).toBeNull();
  });

  it("sends a signed-out URL with other accounts to Add account, keeping the destination", () => {
    window.history.replaceState(null, "", "/u/3/w/x/settings/members");
    vi.spyOn(accountStore.actions, "enterWorkspace").mockImplementation(async () => undefined);
    const other = { index: 0, userId: UserId.parse("01950000-0000-7000-8000-000000000001"), email: "a@b.co", name: "A", image: null };
    vi.spyOn(accountStore, "getState").mockReturnValue({ ...accountStore.getState(), status: "signed-out", accounts: [other] });
    // As in the app's router, the gate is gone once the URL leaves the account's pages.
    function Routed() {
      return useLocation().pathname.startsWith("/u/") ? (
        <AccountGate n="3" slug="x">
          <p>child</p>
        </AccountGate>
      ) : null;
    }
    render(<Routed />);
    expect(window.location.pathname).toBe("/sign-in");
    expect(window.location.search).toBe(`?next=${encodeURIComponent("/u/3/w/x/settings/members")}&add=1`);
  });

  it("keeps the #block target of a signed-out URL in next", () => {
    window.history.replaceState(null, "", "/u/0/w/x/p#block-1");
    vi.spyOn(accountStore.actions, "enterWorkspace").mockImplementation(async () => undefined);
    vi.spyOn(accountStore, "getState").mockReturnValue({ ...accountStore.getState(), status: "signed-out", accounts: [] });
    function Routed() {
      return useLocation().pathname.startsWith("/u/") ? (
        <AccountGate n="0" slug="x">
          <p>child</p>
        </AccountGate>
      ) : null;
    }
    render(<Routed />);
    expect(window.location.search).toBe("?next=%2Fu%2F0%2Fw%2Fx%2Fp%23block-1");
  });

  it("shows 'Workspace not found' with a way home for a non-numeric account index", () => {
    const enter = vi.spyOn(accountStore.actions, "enterWorkspace");
    render(
      <AccountGate n="abc" slug="x">
        <p>child</p>
      </AccountGate>,
    );
    expect(screen.getByRole("heading").textContent).toBe("Workspace not found");
    expect(screen.getByRole("link", { name: "Go home" })).toBeTruthy();
    expect(enter).not.toHaveBeenCalled();
  });

  it("shows a loading status, not a blank screen, while the workspace loads", () => {
    vi.spyOn(accountStore.actions, "enterWorkspace").mockImplementation(async () => new Promise(() => undefined));
    vi.spyOn(accountStore, "getState").mockReturnValue({ ...accountStore.getState(), status: "loading" });
    render(
      <AccountGate n="0" slug="x">
        <p>child</p>
      </AccountGate>,
    );
    expect(screen.getByRole("status").textContent).toMatch(/loading/i);
  });
});
