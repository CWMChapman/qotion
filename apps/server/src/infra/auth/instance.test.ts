import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { TEST_SECRET_ENV } from "../../../test/harness/test-env.ts";
import { newId } from "../../ids.ts";
import { createAuth } from "./instance.ts";

const db = getTestDb();
afterAll(closeTestDb);

afterEach(() => {
  vi.restoreAllMocks();
});

function buildAuth(appUrl: string, isProduction: boolean) {
  return createAuth({
    db,
    appUrl,
    secret: TEST_SECRET_ENV.BETTER_AUTH_SECRET,
    isProduction,
    google: null,
    signupMode: { kind: "open" },
    newId,
    testAuth: false,
    oauth: { enabled: true },
  });
}

describe("createAuth MCP OAuth gating", () => {
  it("disables MCP OAuth with one warn when non-production APP_URL is neither https nor loopback", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const auth = buildAuth("http://100.64.0.1:4340", false);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(auth.oauth).toBeUndefined();
    expect(auth.capabilities.mcp).toBe(false);

    const res = await auth.handle(new Request("http://100.64.0.1:4340/.well-known/oauth-protected-resource/mcp"));
    expect(res.status).toBe(404);
  });

  it.each(["https://notes.example.com", "http://localhost:4319", "http://127.0.0.1:4319"])(
    "enables MCP OAuth in development for %s",
    (appUrl) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const auth = buildAuth(appUrl, false);

      expect(warn).not.toHaveBeenCalled();
      expect(auth.oauth).toBeDefined();
      expect(auth.capabilities.mcp).toBe(true);
    },
  );

  it("keeps the hard failure in production for non-https APP_URL", () => {
    expect(() => buildAuth("http://100.64.0.1:4340", true)).toThrow(
      "MCP resource URL must use HTTPS, except for localhost or loopback IP development URLs",
    );
  });
});
