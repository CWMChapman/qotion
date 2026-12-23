// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiTokensTab } from "./api-tokens/ApiTokensTab.tsx";
import { apiTokensStore } from "./api-tokens/store.ts";
import { ConnectionsTab } from "./connections/ConnectionsTab.tsx";
import { connectionsStore } from "./connections/store.ts";

const list = vi.hoisted(() => vi.fn());
const revoke = vi.hoisted(() => vi.fn());
const tokenList = vi.hoisted(() => vi.fn());
const tokenRevoke = vi.hoisted(() => vi.fn());

vi.mock("./connections/api.ts", () => ({ connectionsApi: { listConnections: list, revokeConnection: revoke } }));
vi.mock("./api-tokens/api.ts", () => ({ apiTokensApi: { listApiTokens: tokenList, revokeApiToken: tokenRevoke } }));
vi.mock("../account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: "u1", workspace: { id: "w1" } }),
}));

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});

afterEach(() => {
  cleanup();
  apiTokensStore.actions.reset();
  connectionsStore.actions.reset();
  vi.resetAllMocks();
});

const connection = { consentId: "c1", clientName: "Agent", workspaces: [], createdAt: "2026-01-01T00:00:00Z" };
const token = {
  id: "t1",
  name: "CI script",
  prefix: "tn_abc",
  scope: "read",
  createdAt: "2026-01-01T00:00:00Z",
  lastUsedAt: null,
  expiresAt: null,
};

/** Clicks the row's Revoke, then confirms it in the dialog. */
async function revokeRow(): Promise<void> {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Revoke" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke" }));
}

describe("integrations settings", () => {
  it("shows a failed load as a banner with Retry, then the empty state", async () => {
    list.mockRejectedValueOnce(new Error("Server unavailable")).mockResolvedValue([]);
    render(<ConnectionsTab />);
    expect(await screen.findByText("Server unavailable")).toBeTruthy();
    expect(screen.queryByText("No connected apps.")).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No connected apps.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Connect Claude" })).toBeTruthy();
  });

  it("keeps the rows and shows an inline alert when revoking a connection fails", async () => {
    list.mockResolvedValue([connection]);
    revoke.mockRejectedValue(new Error("Revoke failed"));
    render(<ConnectionsTab />);
    await revokeRow();
    expect((await screen.findByRole("alert")).textContent).toBe("Revoke failed");
    expect(screen.getByText("Agent")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows the banner with Retry when a reload fails over cached connections", async () => {
    list.mockResolvedValueOnce([connection]).mockRejectedValueOnce(new Error("Server unavailable"));
    list.mockResolvedValue([connection]);
    render(<ConnectionsTab />);
    await screen.findByText("Agent");
    cleanup();
    render(<ConnectionsTab />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Retry" }));
    expect(screen.queryByText("Server unavailable")).toBeNull();
    expect(screen.getByText("Agent")).toBeTruthy();
  });

  it("shows a token skeleton, then a failed load as a banner, then the rows after Retry", async () => {
    tokenList.mockRejectedValueOnce(new Error("Server unavailable")).mockResolvedValue([token]);
    render(<ApiTokensTab />);
    expect(screen.getByRole("status", { name: "Loading API tokens" })).toBeTruthy();
    expect(await screen.findByText("Server unavailable")).toBeTruthy();
    expect(screen.queryByText("No active tokens.")).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("CI script")).toBeTruthy();
    expect(screen.queryByText("Server unavailable")).toBeNull();
  });

  it("keeps the token rows on a failed revoke, and shows the empty state with no tokens", async () => {
    tokenList.mockResolvedValue([token]);
    tokenRevoke.mockRejectedValue(new Error("Revoke failed"));
    render(<ApiTokensTab />);
    await revokeRow();
    expect((await screen.findByRole("alert")).textContent).toBe("Revoke failed");
    expect(screen.getByText("CI script")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();
    tokenList.mockResolvedValue([]);
    render(<ApiTokensTab />);
    expect(await screen.findByText("No active tokens.")).toBeTruthy();
    expect(screen.getByText("Create one to use the API from scripts.")).toBeTruthy();
  });
});
