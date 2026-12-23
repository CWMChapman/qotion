import { ApiError } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { buildBase } from "./base.ts";

describe("buildBase", () => {
  it("rejects trustProxy: true at the type level (X-Forwarded-For spoofing)", () => {
    // @ts-expect-error -- trustProxy accepts an IP/CIDR list only
    const opts: Parameters<typeof buildBase>[0] = { logger: false, apiDocs: false, trustProxy: true };
    expect(opts.trustProxy).toBe(true);
  });

  it("caps bodies at 64 KiB unless a route raises its own limit", async () => {
    const app = await buildBase({ logger: false, apiDocs: false });
    app.post("/__t/default", async () => ({ ok: true }));
    app.post("/__t/big", { bodyLimit: 256 * 1024 }, async () => ({ ok: true }));
    await app.ready();
    const payload = JSON.stringify({ pad: "x".repeat(70 * 1024) });
    const headers = { "content-type": "application/json" };
    const small = await app.inject({ method: "POST", url: "/__t/default", headers, payload: "{}" });
    const capped = await app.inject({ method: "POST", url: "/__t/default", headers, payload });
    const raised = await app.inject({ method: "POST", url: "/__t/big", headers, payload });
    await app.close();
    expect(small.statusCode).toBe(200);
    expect(capped.statusCode).toBe(413);
    expect(raised.statusCode).toBe(200);
  });

  it("an unknown /api path is a 404 ApiError with a requestId", async () => {
    const app = await buildBase({ logger: false, apiDocs: false });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    await app.close();
    expect(res.statusCode).toBe(404);
    const body = ApiError.parse(res.json());
    expect(body.error.code).toBe("NOT_FOUND");
    expect(typeof body.error.requestId).toBe("string");
  });
});
