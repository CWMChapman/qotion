import { ApiTokenInfo, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../common/api/index.ts";
import type { ApiTokensApi } from "./api.ts";
import { createApiTokensStore, describeTokenError } from "./store.ts";

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-000000000010");
const CTX = { account: 0, userId: USER, workspaceId: WS };
const SECRET = `tn_pat_${"B".repeat(43)}`;

function info(n: number): ApiTokenInfo {
  return ApiTokenInfo.parse({
    id: `tok_0${n}`,
    name: `Token ${n}`,
    prefix: "tn_pat_AbCdEf",
    scope: "read",
    expiresAt: null,
    lastUsedAt: null,
    createdAt: "2026-12-09T10:00:00.000Z",
  });
}

const T1 = info(1);
const T2 = info(2);
const T3 = info(3);

function makeApi(overrides: Partial<ApiTokensApi> = {}): ApiTokensApi {
  return {
    listApiTokens: vi.fn(async () => [T1, T2, T3]),
    createApiToken: vi.fn(async ({ input }) => ({
      token: SECRET,
      info: ApiTokenInfo.parse({ ...T1, id: "tok_new", name: input.name }),
    })),
    revokeApiToken: vi.fn(async () => undefined),
    ...overrides,
  };
}

async function loaded(api: ApiTokensApi) {
  const store = createApiTokensStore({ api });
  await store.actions.load(CTX);
  return store;
}

describe("api tokens store", () => {
  it("create returns the secret to the caller and never keeps it in store state", async () => {
    const store = await loaded(makeApi());
    const res = await store.actions.createToken({ name: "CI agent", scope: "read" }, CTX);

    expect(res.token).toBe(SECRET);
    expect(store.getState().tokens[0]?.name).toBe("CI agent");
    expect(JSON.stringify(store.getState())).not.toContain(SECRET);
  });

  it("revoke removes the row optimistically and calls the API", async () => {
    let release: () => void = () => undefined;
    const revokeApiToken = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const store = await loaded(makeApi({ revokeApiToken }));
    const pending = store.actions.revoke(T2.id, CTX);

    expect(store.getState().tokens.map((t) => t.id)).toEqual([T1.id, T3.id]);
    expect(store.getState().pendingIds).toEqual([T2.id]);
    expect(revokeApiToken).toHaveBeenCalledWith({ ...CTX, tokenId: T2.id });

    release();
    await pending;
    expect(store.getState().pendingIds).toEqual([]);
  });

  it("revoke rolls back to the old position and reports the error when the server refuses", async () => {
    const revokeApiToken = vi.fn(async () => {
      throw new ApiError("FORBIDDEN", "Not allowed", { status: 403 });
    });
    const store = await loaded(makeApi({ revokeApiToken }));
    await store.actions.revoke(T2.id, CTX);

    expect(store.getState().tokens.map((t) => t.id)).toEqual([T1.id, T2.id, T3.id]);
    expect(store.getState().pendingIds).toEqual([]);
    expect(store.getState().error).toBe("Couldn't revoke the token. Try again.");
  });

  it("treats revoking an already revoked token as done", async () => {
    const revokeApiToken = vi.fn(async () => {
      throw new ApiError("NOT_FOUND", "Token not found", { status: 404 });
    });
    const store = await loaded(makeApi({ revokeApiToken }));
    await store.actions.revoke(T2.id, CTX);

    expect(store.getState().tokens.map((t) => t.id)).toEqual([T1.id, T3.id]);
    expect(store.getState().pendingIds).toEqual([]);
    expect(store.getState().error).toBeNull();
  });

  it("names the create action when the server refuses a new token", async () => {
    const createApiToken = vi.fn(async () => {
      throw new ApiError("FORBIDDEN", "Not allowed", { status: 403 });
    });
    const store = await loaded(makeApi({ createApiToken }));
    const err: unknown = await store.actions.createToken({ name: "CI", scope: "read" }, CTX).catch((e: unknown) => e);

    expect(describeTokenError(err, "create")).toBe("Couldn't create the token. Try again.");
  });

  it("says a rejected expiry and an unknown API error in words, never the server message", () => {
    const expiry = new ApiError("VALIDATION_FAILED", "Validation failed", {
      status: 400,
      details: [{ in: "body", path: "/expiresAt" }],
    });
    const bare = new ApiError("VALIDATION_FAILED", "Validation failed", { status: 400 });
    expect(describeTokenError(expiry, "create")).toBe("Expiry must be in the future");
    expect(describeTokenError(bare, "create")).toBe("Some of what you entered was not accepted. Check it and try again.");
  });

  it("maps the token limit to a readable message", () => {
    const limit = new ApiError("VALIDATION_FAILED", "limit", { status: 400, details: { reason: "TOKEN_LIMIT" } });
    const other = new ApiError("FORBIDDEN", "Not allowed", { status: 403 });
    expect(describeTokenError(limit, "create")).toBe("This workspace already has 20 active tokens. Revoke one first.");
    expect(describeTokenError(other, "load")).toBe("Couldn't load API tokens. Try again.");
    expect(describeTokenError(new ApiError("NOT_FOUND", "x", { status: 404 }), "load")).toBe(
      "API tokens aren't available here — reload Settings",
    );
    expect(describeTokenError("boom", "load")).toBe("Request failed");
  });
});
