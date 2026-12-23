// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import { ACCOUNT_HEADER } from "@tn/core/contracts";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureApi } from "../../common/api/index.ts";
import { setupDom } from "../../test/dom.ts";
import { InviteTokenRoute } from "./InviteTokenRoute.tsx";
import { InviteView } from "./InviteView.tsx";
import { clearToken, readToken, stashToken } from "./pendingToken.ts";

setupDom();

const TOKEN = "3q2-7wJm0aXk5Vn8Zt1Rb4Yc6Hd9Lf2Pg0Se3Ui7Oo";
const USER_ID = "01950000-0000-7000-8000-000000000001";
const WORKSPACE_ID = "01950000-0000-7000-8000-000000000011";
const STORAGE_KEY = "tn:v1:pending-invite";

const DEFAULT_ACCOUNT = {
  index: 0,
  userId: USER_ID,
  email: "ada@example.com",
  name: "Ada Lovelace",
  image: null,
};

const DEFAULT_PREVIEW = {
  workspace: { name: "Design team", icon: "🎨" },
  inviterName: "Ada Lovelace",
  role: "member" as const,
  mode: "strict" as const,
  emailHint: "g***@example.com",
  status: "pending" as const,
  alreadyMember: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function errorResponse(code: string, status: number, message = code): Response {
  return jsonResponse({ error: { code, message } }, status);
}

describe("InviteTokenRoute and InviteView", () => {
  beforeEach(() => {
    clearToken();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/invite");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearToken();
    window.sessionStorage.clear();
  });

  it("preselects the account the invite was sent to", async () => {
    stashToken(TOKEN);
    const invited = { ...DEFAULT_ACCOUNT, index: 1, userId: "01950000-0000-7000-8000-000000000002", email: "gil@example.com" };
    const other = { ...DEFAULT_ACCOUNT, index: 2, userId: "01950000-0000-7000-8000-000000000003", email: "zed@example.com" };
    configureApi({
      fetch: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/v1/accounts") return jsonResponse({ accounts: [DEFAULT_ACCOUNT, invited, other] });
        return jsonResponse(DEFAULT_PREVIEW);
      },
    });

    render(<InviteView />);

    await waitFor(() => expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("1"));
  });

  it("keeps the picked account's preview when the invited account's preview lands late", async () => {
    stashToken(TOKEN);
    const invited = { ...DEFAULT_ACCOUNT, index: 1, userId: "01950000-0000-7000-8000-000000000002", email: "gil@example.com" };
    const other = { ...DEFAULT_ACCOUNT, index: 2, userId: "01950000-0000-7000-8000-000000000003", email: "zed@example.com" };
    const previewed: string[] = [];
    let releaseLate: (res: Response) => void = () => undefined;
    configureApi({
      fetch: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/v1/accounts") return jsonResponse({ accounts: [DEFAULT_ACCOUNT, invited, other] });
        const account = new Headers(init?.headers).get(ACCOUNT_HEADER) ?? "";
        previewed.push(account);
        if (account === "1") return new Promise<Response>((resolve) => (releaseLate = resolve));
        return jsonResponse({ ...DEFAULT_PREVIEW, workspace: { name: `Seen by ${account}`, icon: null } });
      },
    });

    render(<InviteView />);
    await waitFor(() => expect(previewed).toEqual(["2", "1"]));
    await userEvent.setup().selectOptions(screen.getByRole("combobox"), "0");
    expect(await screen.findByRole("heading", { name: "Seen by 0" })).toBeTruthy();
    releaseLate(jsonResponse({ ...DEFAULT_PREVIEW, workspace: { name: "Seen by 1", icon: null } }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByRole("heading").textContent).toBe("Seen by 0");
    expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("0");
  });

  it("visiting /invite/:token stashes token in sessionStorage and replaces URL with /invite without fetching", () => {
    const fetchSpy = vi.fn<typeof globalThis.fetch>();
    configureApi({ fetch: fetchSpy });
    window.history.replaceState(null, "", `/invite/${TOKEN}`);

    render(<InviteTokenRoute token={TOKEN} />);

    expect(window.location.pathname).toBe("/invite");
    expect(window.location.search).toBe("");
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBe(TOKEN);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders 'No invite' when no token is stashed", () => {
    const fetchSpy = vi.fn<typeof globalThis.fetch>();
    configureApi({ fetch: fetchSpy });

    render(<InviteView />);

    expect(screen.getByText("No invite")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("redirects signed-out users to /sign-in?next=%2Finvite without the token in the URL", async () => {
    stashToken(TOKEN);
    configureApi({
      fetch: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/v1/accounts") {
          return jsonResponse({ accounts: [] });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });

    render(<InviteView />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/sign-in");
    });
    expect(window.location.search).toBe("?next=%2Finvite");
    expect(window.location.href).not.toContain(TOKEN);
  });

  it("posts only preview on mount, and Join triggers exactly one accept call and navigates to the workspace", async () => {
    stashToken(TOKEN);
    const calls: string[] = [];
    configureApi({
      fetch: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url === "/api/v1/accounts") {
          return jsonResponse({ accounts: [DEFAULT_ACCOUNT] });
        }
        if (url === "/api/v1/invitations/preview") {
          return jsonResponse(DEFAULT_PREVIEW);
        }
        if (url === "/api/v1/invitations/accept") {
          return jsonResponse({ workspaceId: WORKSPACE_ID, workspaceSlug: "design-team", alreadyMember: false });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });

    render(<InviteView />);

    expect(await screen.findByText(/Design team/)).toBeTruthy();
    expect(screen.getByText(/Invited by Ada Lovelace/)).toBeTruthy();
    expect(calls).toEqual(["GET /api/v1/accounts", "POST /api/v1/invitations/preview"]);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Join" }));

    await waitFor(() => {
      expect(window.location.pathname).toBe("/u/0/w/design-team");
    });
    expect(calls.filter((c) => c === "POST /api/v1/invitations/accept")).toHaveLength(1);
    expect(readToken()).toBeNull();
  });

  it.each([
    { code: "INVITE_INVALID", status: 404, expected: "This invite link is invalid or has expired" },
    { code: "INVITE_REVOKED", status: 410, expected: "This invite link is invalid or has expired" },
    { code: "INVITE_EXPIRED", status: 410, expected: "This invite link is invalid or has expired" },
    { code: "INVITE_USED", status: 410, expected: "This invite was already used" },
  ])("renders terminal error message for $code and clears token", async ({ code, status, expected }) => {
    stashToken(TOKEN);
    configureApi({
      fetch: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/v1/accounts") {
          return jsonResponse({ accounts: [DEFAULT_ACCOUNT] });
        }
        if (url === "/api/v1/invitations/preview") {
          return jsonResponse(DEFAULT_PREVIEW);
        }
        if (url === "/api/v1/invitations/accept") {
          return errorResponse(code, status);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });

    render(<InviteView />);
    const joinBtn = await screen.findByRole("button", { name: "Join" });
    const user = userEvent.setup();
    await user.click(joinBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(expected);
    expect(readToken()).toBeNull();
    expect(screen.getByRole("link", { name: "Go to your workspace" }).getAttribute("href")).toBe("/");
  });

  it("renders email mismatch message with add-account link (next=/invite) and keeps token", async () => {
    stashToken(TOKEN);
    configureApi({
      fetch: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/v1/accounts") {
          return jsonResponse({ accounts: [DEFAULT_ACCOUNT] });
        }
        if (url === "/api/v1/invitations/preview") {
          return jsonResponse(DEFAULT_PREVIEW);
        }
        if (url === "/api/v1/invitations/accept") {
          return errorResponse("INVITE_EMAIL_MISMATCH", 403);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      },
    });

    render(<InviteView />);
    const joinBtn = await screen.findByRole("button", { name: "Join" });
    const user = userEvent.setup();
    await user.click(joinBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("This invite is for g***@example.com. Switch account");
    const addLink = screen.getByRole("link", { name: "Add account" });
    expect(addLink.getAttribute("href")).toBe("/sign-in?next=%2Finvite");
    expect(readToken()).toBe(TOKEN);
  });
});
