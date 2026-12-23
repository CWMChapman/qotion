// @vitest-environment jsdom
import {
  ACCOUNT_HEADER,
  type DeviceAccount,
  UserId,
  WorkspaceId,
  type WorkspaceSummary,
} from "@tn/core/contracts";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configureApi } from "../../../common/api/index.ts";
import { navigate } from "../../../common/routing/index.ts";
import { setupDom } from "../../../test/dom.ts";
import { accountStore } from "../store.ts";
import { AccountSwitcher } from "./AccountSwitcher.tsx";

setupDom();

const ids = ["01950000-0000-7000-8000-000000000001", "01950000-0000-7000-8000-000000000002"].map((v) => UserId.parse(v));
const ADA: DeviceAccount = { index: 0, userId: ids[0] as UserId, email: "ada@test.local", name: "Ada", image: null };
const BOB: DeviceAccount = { index: 1, userId: ids[1] as UserId, email: "bob@test.local", name: "Bob", image: null };

function ws(slug: string): WorkspaceSummary {
  return {
    id: WorkspaceId.parse(slug === "ada" ? "01950000-0000-7000-8000-000000000010" : "01950000-0000-7000-8000-000000000011"),
    slug,
    name: `${slug} space`,
    icon: null,
    kind: "personal",
    role: "owner",
  };
}

/** Stateful fake server: sign-out removes the pinned account and shifts later indexes down. */
function installServer(opts: { failSignOut?: boolean } = {}): void {
  let accounts: DeviceAccount[] = [ADA, BOB];
  const json = (body: unknown): Response =>
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  configureApi({
    fetch: async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
      const pinned = Number(new Headers(init?.headers).get(ACCOUNT_HEADER));
      if (url === "/api/v1/accounts") return json({ accounts });
      if (url === "/api/v1/workspaces") return json({ workspaces: [ws(pinned === 0 && accounts[0]?.email === "ada@test.local" ? "ada" : "bob")] });
      if (url === "/api/v1/me/sign-out") {
        if (opts.failSignOut === true) return new Response("{}", { status: 400, headers: { "content-type": "application/json" } });
        accounts = accounts.filter((a) => a.index !== pinned).map((a, i) => ({ ...a, index: i }));
        return new Response(null, { status: 204 });
      }
      return new Response("Not found", { status: 404 });
    },
  });
}

async function open(start: string): Promise<ReturnType<typeof userEvent.setup>> {
  vi.spyOn(accountStore.actions, "boot").mockImplementation(async () => undefined);
  vi.spyOn(accountStore, "getState").mockReturnValue({
    ...accountStore.getState(),
    accounts: [ADA, BOB],
    status: "ready",
    current: { index: start.startsWith("/u/1") ? 1 : 0, user: start.startsWith("/u/1") ? BOB : ADA },
    workspace: { workspace: ws(start.startsWith("/u/1") ? "bob" : "ada"), teams: [] },
  });
  const user = userEvent.setup();
  render(<AccountSwitcher />);
  act(() => navigate(start));
  await user.click(screen.getByRole("button", { name: /space/i }));
  return user;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  navigate("/");
});

describe("AccountSwitcher sign-out", () => {
  it("log out of all accounts lands on sign-in with the logged-out state", async () => {
    installServer();
    const user = await open("/u/0/w/ada");
    await user.click(await screen.findByRole("button", { name: "Log out of all accounts" }));
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/sign-in?signed_out=1"));
  });

  it("logging out the active account while another remains goes to /", async () => {
    installServer();
    const user = await open("/u/0/w/ada");
    await user.click(await screen.findByRole("button", { name: "Log out ada@test.local" }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("logging out a lower-index account re-points the URL at the active user's new index", async () => {
    installServer();
    const user = await open("/u/1/w/bob");
    await user.click(await screen.findByRole("button", { name: "Log out ada@test.local" }));
    await waitFor(() => expect(window.location.pathname).toBe("/u/0/w/bob"));
  });

  it("a failed log out shows an alert and stays put", async () => {
    installServer({ failSignOut: true });
    const user = await open("/u/0/w/ada");
    await user.click(await screen.findByRole("button", { name: "Log out bob@test.local" }));
    expect((await screen.findByText(/could not log out/i)).getAttribute("role")).toBe("alert");
    expect(window.location.pathname).toBe("/u/0/w/ada");
  });
});

describe("AccountSwitcher focus", () => {
  it("does not put initial focus on a Log out button", async () => {
    installServer();
    await open("/u/0/w/ada");
    await screen.findByRole("button", { name: "Log out bob@test.local" });
    await waitFor(() => expect(document.activeElement?.className).toContain("account-switcher__ws"));
  });
});
