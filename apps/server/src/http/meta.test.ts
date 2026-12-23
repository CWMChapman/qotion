import { ApiError, Meta } from "@tn/core/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { buildTestApp } from "../../test/harness/app.ts";
import { metaPlugin } from "./meta.ts";

const apps: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app) await app.close();
  }
});

async function makeApp() {
  const app = await buildTestApp({
    plugins: [
      {
        plugin: async (instance) =>
          instance.register(metaPlugin, {
            version: "1.2.3",
            capabilities: { google: true, testAuth: false },
          }),
      },
    ],
  });
  apps.push(app);
  return app;
}

describe("getMeta", () => {
  it("returns 200, parses Meta, and exposes only the documented keys", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/meta" });
    expect(res.statusCode).toBe(200);
    const raw = res.json() as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(["capabilities", "minClientVersion", "protocol", "serverVersion"]);
    expect(Meta.parse(raw)).toEqual({
      serverVersion: "1.2.3",
      protocol: 1,
      minClientVersion: "0.0.0",
      capabilities: { google: true, testAuth: false },
    });
  });

  it("POST /api/v1/meta returns 404 ApiError", async () => {
    const app = await makeApp();
    const res = await app.inject({ method: "POST", url: "/api/v1/meta" });
    expect(res.statusCode).toBe(404);
    expect(ApiError.parse(res.json()).error.code).toBe("NOT_FOUND");
  });
});
