import { describe, expect, it } from "vitest";
import {
  ActivityItem,
  CreateApiTokenRequest,
  ERROR_STATUS,
  OAuthErrorBody,
  SafeNextPath,
} from "../../index.ts";

const AUTHORIZE_PREFIX = "/api/auth/oauth2/authorize?";

describe("MCP REST and OAuth contracts", () => {
  it.each([
    ["64 chars", "a".repeat(64), true],
    ["65 chars", "a".repeat(65), false],
    ["empty", "", false],
  ])("CreateApiTokenRequest name: %s", (_label, name, ok) => {
    expect(CreateApiTokenRequest.safeParse({ name, scope: "read" }).success).toBe(ok);
  });

  it("CreateApiTokenRequest rejects unknown members and bad scopes", () => {
    expect(CreateApiTokenRequest.safeParse({ name: "x", scope: "read", extra: 1 }).success).toBe(false);
    expect(CreateApiTokenRequest.safeParse({ name: "x", scope: "admin" }).success).toBe(false);
  });

  it("ActivityItem accepts a system actor with a null userId", () => {
    const item = {
      seq: 1,
      at: "2026-12-09T10:00:00.000Z",
      verb: "page.updated",
      actor: { kind: "system", userId: null, name: null, clientName: null },
    };
    expect(ActivityItem.safeParse(item).success).toBe(true);
  });

  it.each([
    ["a 1,500-char authorize path", `${AUTHORIZE_PREFIX}${"a".repeat(1500 - AUTHORIZE_PREFIX.length)}`, true],
    ["2,048 chars", `/${"a".repeat(2047)}`, true],
    ["2,049 chars", `/${"a".repeat(2048)}`, false],
    ["scheme-relative", "//evil", false],
    ["slash backslash", "/\\evil", false],
  ])("SafeNextPath: %s", (_label, path, ok) => {
    expect(SafeNextPath.safeParse(path).success).toBe(ok);
  });

  it("OAuthErrorBody parses an RFC 6749 error without a description", () => {
    expect(OAuthErrorBody.parse({ error: "invalid_grant" })).toEqual({ error: "invalid_grant" });
    expect(OAuthErrorBody.safeParse({ error_description: "x" }).success).toBe(false);
  });

  it("ERROR_STATUS maps the MCP codes", () => {
    expect(ERROR_STATUS.INVALID_TOKEN).toBe(401);
    expect(ERROR_STATUS.WORKSPACE_REQUIRED).toBe(400);
  });
});
