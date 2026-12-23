import { ApiError, Health } from "@tn/core/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { buildTestApp } from "../../test/harness/app.ts";
import { healthPlugin } from "./health.ts";

const apps: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  while (apps.length > 0) {
    const app = apps.pop();
    if (app) await app.close();
  }
});

async function makeApp(ready: () => Promise<boolean>, readyCacheMs?: number) {
  const app = await buildTestApp({
    plugins: [
      {
        plugin: async (instance) =>
          instance.register(healthPlugin, readyCacheMs === undefined ? { ready } : { ready, readyCacheMs }),
      },
    ],
  });
  apps.push(app);
  return app;
}

describe("getHealthz", () => {
  it("returns 200 and parses Health", async () => {
    const app = await makeApp(async () => false);
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(Health.parse(res.json())).toEqual({ ok: true });
  });
});

describe("getReadyz", () => {
  it("returns 200 and parses Health when ready is true", async () => {
    const app = await makeApp(async () => true);
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(200);
    expect(Health.parse(res.json())).toEqual({ ok: true });
  });

  it("returns 503 NOT_READY ApiError with no details when ready is false", async () => {
    const app = await makeApp(async () => false);
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(503);
    const body = ApiError.parse(res.json());
    expect(body.error.code).toBe("NOT_READY");
    expect(body.error.details).toBeUndefined();
  });

  it("returns 503 NOT_READY (not 500) when the readiness probe rejects", async () => {
    const app = await makeApp(() => Promise.reject(new Error("ECONNREFUSED")));
    const res = await app.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(503);
    const body = ApiError.parse(res.json());
    expect(body.error.code).toBe("NOT_READY");
    expect(body.error.details).toBeUndefined();
  });

  it("50 concurrent probes call ready() once", async () => {
    let calls = 0;
    const app = await makeApp(async () => {
      calls += 1;
      return true;
    });
    const results = await Promise.all(
      Array.from({ length: 50 }, () => app.inject({ method: "GET", url: "/readyz" })),
    );
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(calls).toBe(1);
  });

  it("re-probes once the cache window has passed", async () => {
    let calls = 0;
    const app = await makeApp(async () => {
      calls += 1;
      return true;
    }, 0);
    await app.inject({ method: "GET", url: "/readyz" });
    await app.inject({ method: "GET", url: "/readyz" });
    expect(calls).toBe(2);
  });
});
