// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate } from "../../common/routing/index.ts";
import { setupDom } from "../../test/dom.ts";
import { accountStore } from "./store.ts";
import { SignInView } from "./SignInView.tsx";

setupDom();

function meta(google: boolean, testAuth: boolean, oidc?: { name: string }) {
  return { serverVersion: "1", protocol: 1, minClientVersion: "0.0.0", capabilities: { google, testAuth, ...(oidc === undefined ? {} : { oidc }) } };
}

function setMeta(google: boolean, testAuth: boolean, oidc?: { name: string }): void {
  vi.spyOn(accountStore.actions, "boot").mockImplementation(async () => undefined);
  vi.spyOn(accountStore, "getState").mockReturnValue({
    ...accountStore.getState(),
    meta: meta(google, testAuth, oidc),
    status: "signed-out",
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  navigate("/");
});

describe("SignInView", () => {
  it("offers only Continue with Google when testAuth is off", () => {
    setMeta(true, false);
    render(<SignInView />);
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByText(/password/i)).toBeNull();
  });

  it("marks the test form dev-only when testAuth is on", () => {
    setMeta(true, true);
    render(<SignInView />);
    expect(screen.getByText(/dev only/i)).toBeTruthy();
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });

  it("shows friendly errors for the google and account_limit params", () => {
    setMeta(true, false);
    render(<SignInView />);
    act(() => navigate("/sign-in?error=account_limit"));
    expect(screen.getByRole("alert").textContent).toMatch(/5 accounts/);
  });

  it("disables the button and shows progress while redirecting", async () => {
    setMeta(true, false);
    vi.spyOn(accountStore.actions, "signInGoogle").mockImplementation(() => new Promise(() => undefined));
    render(<SignInView />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Continue with Google" }));
    const busy = screen.getByRole("button", { name: /redirecting/i });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers the server's own provider by name and sends the browser there", async () => {
    setMeta(false, false, { name: "Pocket ID" });
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign });
    vi.spyOn(accountStore.actions, "signInOidc").mockResolvedValue("https://id.example.test/authorize");
    render(<SignInView />);
    expect(screen.queryByText(/not configured/)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Continue with Pocket ID" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://id.example.test/authorize"));
  });

  it("shows a logged-out notice after sign-out", () => {
    setMeta(true, false);
    render(<SignInView />);
    act(() => navigate("/sign-in?signed_out=1"));
    expect(screen.getByRole("status").textContent).toMatch(/logged out/i);
  });

  it("resumes OAuth authorize via location.assign after test sign-in", async () => {
    setMeta(false, true);
    const query = "?client_id=c1&code_challenge=cc1&sig=s1";
    const loc = window.location;
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...loc,
      pathname: "/sign-in",
      search: query,
      assign,
    });
    vi.spyOn(accountStore.actions, "signInTest").mockResolvedValue({
      accountIndex: 0,
      created: false,
      personalSlug: "me-0",
      landingSlug: "me-0",
    });

    render(<SignInView />);
    act(() => navigate(`/sign-in${query}`));

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "ada@test.local");
    await user.type(screen.getByLabelText("Name (optional)"), "Ada");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(`/api/auth/oauth2/authorize${query}`);
    });
  });
});
