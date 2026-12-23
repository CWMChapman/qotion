import { type UserId, type WorkspaceId, type WorkspaceSummary } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import type { OAuthConsentApi } from "./api.ts";
import { canAllow, createOAuthConsentStore } from "./store.ts";

const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;
const WS_1 = "01950000-0000-7000-8000-000000000010" as WorkspaceId;
const WS_2 = "01950000-0000-7000-8000-000000000011" as WorkspaceId;
const CTX = { account: 0, userId: USER_ID };
const QUERY = "response_type=code&client_id=c1&sig=s1";

const WORKSPACES: WorkspaceSummary[] = [
  { id: WS_1, slug: "ada", name: "Ada's workspace", icon: null, kind: "personal", role: "owner" },
  { id: WS_2, slug: "team", name: "Design team", icon: null, kind: "shared", role: "member" },
];

function makeApi(overrides: Partial<OAuthConsentApi> = {}): OAuthConsentApi {
  return {
    getConsentInfo: vi.fn().mockResolvedValue({ clientId: "c1", name: "Claude", redirectHost: "claude.ai" }),
    listWorkspaces: vi.fn().mockResolvedValue(WORKSPACES),
    submitConsent: vi.fn().mockResolvedValue({ redirectUri: "https://claude.ai/cb?code=123" }),
    ...overrides,
  };
}

describe("oauth-consent store", () => {
  it("disables Allow when 0 workspaces are selected and while submitting", async () => {
    const api = makeApi();
    const navigate = vi.fn();
    const store = createOAuthConsentStore({ api, navigate });

    await store.actions.load(CTX, QUERY);
    expect(canAllow(store.getState())).toBe(false);

    await store.actions.allow(CTX, QUERY);
    expect(api.submitConsent).not.toHaveBeenCalled();

    store.actions.toggleWorkspace(WS_1);
    expect(canAllow(store.getState())).toBe(true);

    let resolveSubmit: ((v: { redirectUri: string }) => void) | undefined;
    vi.mocked(api.submitConsent).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve;
        }),
    );

    const pending = store.actions.allow(CTX, QUERY);
    expect(store.getState().submitting).toBe(true);
    expect(canAllow(store.getState())).toBe(false);

    resolveSubmit?.({ redirectUri: "https://claude.ai/cb?code=123" });
    await pending;
    expect(navigate).toHaveBeenCalledWith("https://claude.ai/cb?code=123");
  });

  it("surfaces ApiError code when submitConsent fails", async () => {
    const api = makeApi({
      submitConsent: vi.fn().mockRejectedValue(new ApiError("ACCOUNT_MISMATCH", "Wrong account", { status: 409 })),
    });
    const store = createOAuthConsentStore({ api, navigate: vi.fn() });

    await store.actions.load(CTX, QUERY);
    store.actions.toggleWorkspace(WS_1);
    await store.actions.allow(CTX, QUERY);

    expect(store.getState().submitting).toBe(false);
    expect(store.getState().errorCode).toBe("ACCOUNT_MISMATCH");
    expect(store.getState().error).toBe("Wrong account");
  });

  it("Cancel sends accept: false and navigates to redirectUri", async () => {
    const api = makeApi({
      submitConsent: vi.fn().mockResolvedValue({ redirectUri: "https://claude.ai/cb?error=access_denied" }),
    });
    const navigate = vi.fn();
    const store = createOAuthConsentStore({ api, navigate });

    await store.actions.load(CTX, QUERY);
    await store.actions.cancel(CTX, QUERY);

    expect(api.submitConsent).toHaveBeenCalledWith(CTX, {
      workspaceIds: [WS_1],
      oauthQuery: QUERY,
      accept: false,
    });
    expect(navigate).toHaveBeenCalledWith("https://claude.ai/cb?error=access_denied");
  });

  it("does not navigate to javascript: redirectUri", async () => {
    const api = makeApi({
      submitConsent: vi.fn().mockResolvedValue({ redirectUri: "javascript:alert(1)" }),
    });
    const navigate = vi.fn();
    const store = createOAuthConsentStore({ api, navigate });

    await store.actions.load(CTX, QUERY);
    store.actions.toggleWorkspace(WS_1);
    await store.actions.allow(CTX, QUERY);

    expect(navigate).not.toHaveBeenCalled();
    expect(store.getState().submitting).toBe(false);
    expect(store.getState().errorCode).toBe("INVALID_REDIRECT_URI");
  });
});
