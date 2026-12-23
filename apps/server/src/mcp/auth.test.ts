import type { ConsentId, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { authenticate, McpHttpError } from "./auth.ts";
import type { McpAuthPort } from "./ports.ts";

const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;
const WORKSPACE_ID = "01950000-0000-7000-8000-000000000010" as WorkspaceId;
const CONSENT_ID = "01950000-0000-7000-8000-000000000020" as ConsentId;
const VALID_PAT = `tn_pat_${"a".repeat(43)}`;
const CREATED_AT = new Date("2026-01-01T00:00:00Z");

function makePort(overrides: Partial<McpAuthPort> = {}): McpAuthPort {
  return {
    verifyAccessToken: vi.fn(async () => null),
    verifyApiToken: vi.fn(async () => null),
    grantedWorkspaces: vi.fn(async () => []),
    memberSince: vi.fn(async () => null),
    locate: vi.fn(async () => null),
    ...overrides,
  };
}

describe("mcp authenticate", () => {
  it("rejects missing Authorization header with 401 and no invalid_token error", async () => {
    const port = makePort();
    await expect(authenticate({ headers: {} }, port)).rejects.toMatchObject({
      status: 401,
      oauthError: undefined,
    });
  });

  it("rejects non-Bearer Authorization header with 401", async () => {
    const port = makePort();
    await expect(authenticate({ headers: { authorization: "Basic abc" } }, port)).rejects.toBeInstanceOf(McpHttpError);
  });

  it("rejects malformed tn_pat_x with 401 invalid_token and never calls verifyApiToken", async () => {
    const verifyApiToken = vi.fn(async () => null);
    const port = makePort({ verifyApiToken });
    await expect(authenticate({ headers: { authorization: "Bearer tn_pat_x" } }, port)).rejects.toMatchObject({
      status: 401,
      oauthError: "invalid_token",
    });
    expect(verifyApiToken).not.toHaveBeenCalled();
  });

  it("rejects tn_pat_ with invalid charset without calling verifyApiToken", async () => {
    const verifyApiToken = vi.fn(async () => null);
    const port = makePort({ verifyApiToken });
    const badPat = `tn_pat_${"!".repeat(43)}`;
    await expect(authenticate({ headers: { authorization: `Bearer ${badPat}` } }, port)).rejects.toMatchObject({
      status: 401,
      oauthError: "invalid_token",
    });
    expect(verifyApiToken).not.toHaveBeenCalled();
  });

  it("returns pat principal when valid tn_pat_ verifies", async () => {
    const verifyApiToken = vi.fn(async () => ({
      tokenId: "tok-1",
      userId: USER_ID,
      workspaceId: WORKSPACE_ID,
      scope: "read" as const,
      createdAt: CREATED_AT,
    }));
    const port = makePort({ verifyApiToken });
    const principal = await authenticate({ headers: { authorization: `Bearer ${VALID_PAT}` } }, port);
    expect(principal).toEqual({
      kind: "pat",
      userId: USER_ID,
      tokenId: "tok-1",
      clientId: "pat:tok-1",
      workspaceId: WORKSPACE_ID,
      scope: "read",
      createdAt: CREATED_AT,
    });
  });

  it("returns oauth principal with scope read_write for valid JWT", async () => {
    const verifyAccessToken = vi.fn(async () => ({
      userId: USER_ID,
      clientId: "client-1",
      consentId: CONSENT_ID,
      expiresAt: new Date("2026-01-02T00:00:00Z"),
    }));
    const port = makePort({ verifyAccessToken });
    const principal = await authenticate({ headers: { authorization: "Bearer header.payload.sig" } }, port);
    expect(principal).toEqual({
      kind: "oauth",
      userId: USER_ID,
      clientId: "client-1",
      consentId: CONSENT_ID,
      scope: "read_write",
    });
  });

  it("rejects unknown JWT with 401 invalid_token", async () => {
    const port = makePort();
    await expect(authenticate({ headers: { authorization: "Bearer bad.jwt" } }, port)).rejects.toMatchObject({
      status: 401,
      oauthError: "invalid_token",
    });
  });
});
