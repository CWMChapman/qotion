// @vitest-environment jsdom
import type { UserId, WorkspaceId } from "@tn/core/contracts";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate } from "../../common/routing/index.ts";
import { setupDom } from "../../test/dom.ts";
import { accountStore } from "../account/index.ts";
import { ConsentView } from "./ConsentView.tsx";
import { oauthConsentStore } from "./store.ts";

setupDom();

const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;
const WS_ID = "01950000-0000-7000-8000-000000000010" as WorkspaceId;

afterEach(() => {
  vi.restoreAllMocks();
  oauthConsentStore.actions.reset();
  navigate("/");
});

describe("ConsentView", () => {
  it("renders client name as literal text, shows redirect host, and states read+write wording", () => {
    vi.spyOn(accountStore, "getState").mockReturnValue({
      ...accountStore.getState(),
      status: "ready",
      current: {
        index: 0,
        user: { index: 0, userId: USER_ID, email: "ada@example.com", name: "Ada", image: null },
      },
    });
    vi.spyOn(oauthConsentStore.actions, "load").mockImplementation(async () => undefined);
    vi.spyOn(oauthConsentStore, "getState").mockReturnValue({
      loading: false,
      submitting: false,
      info: {
        clientId: "c1",
        name: "<img src=x onerror=alert(1)>",
        redirectHost: "claude.ai",
      },
      workspaces: [{ id: WS_ID, slug: "ada", name: "Ada's workspace", icon: null, kind: "personal", role: "owner" }],
      selectedIds: [],
      error: null,
      errorCode: null,
    });

    navigate("/oauth/consent?client_id=c1&sig=s1");
    const { container } = render(<ConsentView />);

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(heading.textContent).toContain("wants to read and change pages and databases in the workspaces you select");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Redirects to claude.ai")).toBeTruthy();
    expect(screen.getByText("Signed in as ada@example.com")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Use another account" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Allow" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("explains an ACCOUNT_MISMATCH (409) failure and keeps Allow retryable", () => {
    vi.spyOn(accountStore, "getState").mockReturnValue({
      ...accountStore.getState(),
      status: "ready",
      current: {
        index: 0,
        user: { index: 0, userId: USER_ID, email: "ada@example.com", name: "Ada", image: null },
      },
    });
    vi.spyOn(oauthConsentStore.actions, "load").mockImplementation(async () => undefined);
    vi.spyOn(oauthConsentStore, "getState").mockReturnValue({
      loading: false,
      submitting: false,
      info: { clientId: "c1", name: "Claude", redirectHost: "claude.ai" },
      workspaces: [{ id: WS_ID, slug: "ada", name: "Ada's workspace", icon: null, kind: "personal", role: "owner" }],
      selectedIds: [WS_ID],
      error: "Account mismatch",
      errorCode: "ACCOUNT_MISMATCH",
    });

    navigate("/oauth/consent?client_id=c1&sig=s1");
    render(<ConsentView />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("active account is not ada@example.com");
    expect(alert.textContent).not.toContain("ACCOUNT_MISMATCH");
    expect((screen.getByRole("button", { name: "Allow" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
