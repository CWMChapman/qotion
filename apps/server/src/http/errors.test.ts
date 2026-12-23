import { ApiError } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp } from "../../test/harness/app.ts";
import { AppError } from "../errors.ts";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp({
    plugins: [
      {
        plugin: async (a) => {
          a.get("/__t/app-error", async () => {
            throw new AppError("ACCOUNT_MISMATCH", "secret internal detail", { sql: "SELECT 1" });
          });
          a.get("/__t/unknown", async () => {
            throw new Error("SELECT secret FROM users");
          });
          a.post("/__t/small", { bodyLimit: 64 * 1024 }, async () => ({ ok: true }));
        },
      },
    ],
  });
});
afterAll(async () => {
  await app.close();
});

describe("error mapping", () => {
  it("AppError → its status and the standard body, no stack", async () => {
    const res = await app.inject({ method: "GET", url: "/__t/app-error" });
    expect(res.statusCode).toBe(409);
    const body = ApiError.parse(res.json());
    expect(body.error.code).toBe("ACCOUNT_MISMATCH");
    expect(body.error.requestId).toBeTypeOf("string");
    expect(res.body).not.toMatch(/stack|secret internal detail|SELECT/);
  });

  it("an unknown error → 500 INTERNAL without its text", async () => {
    const res = await app.inject({ method: "GET", url: "/__t/unknown" });
    expect(res.statusCode).toBe(500);
    expect(ApiError.parse(res.json()).error.code).toBe("INTERNAL");
    expect(res.body).not.toContain("SELECT");
  });

  it("70 KiB on a 64 KiB route → 413 PAYLOAD_TOO_LARGE", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/__t/small",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ x: "a".repeat(70 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(ApiError.parse(res.json()).error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("an unsupported media type → 415", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/__t/small",
      headers: { "content-type": "application/xml" },
      payload: "hi",
    });
    expect(res.statusCode).toBe(415);
    expect(ApiError.parse(res.json()).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
  });
});
