import { ApiError, IfMatchHeaders, Redirect } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { API_TAGS, routeSchema, type RouteAuth } from "./route-doc.ts";

const Body = z.object({ name: z.string() }).meta({ id: "M2DocBody" });
const Out = z.object({ ok: z.boolean() }).meta({ id: "M2DocOut" });
const RESPONSE = { status: 200, schema: Out, description: "Done", example: { ok: true } } as const;
const DESC = "Test-only route used to check the automatic documentation.";

function responseStatuses(schema: { response?: unknown }): number[] {
  const response = schema.response;
  return typeof response === "object" && response !== null ? Object.keys(response).map(Number) : [];
}

function headerNames(schema: { headers?: unknown }): string[] {
  const headers = schema.headers;
  return headers instanceof z.ZodObject ? Object.keys(headers.shape) : [];
}

describe("routeSchema (auth extensions)", () => {
  it("session POST: pin header params and 400/401/403/409/413/415/429 as ApiError", () => {
    const schema = routeSchema({
      operationId: "m2SessionPost",
      summary: "Session post",
      description: DESC,
      tags: ["me"],
      auth: "session",
      body: Body,
      response: RESPONSE,
      errors: [],
    });
    expect(headerNames(schema)).toEqual(["x-tn-account", "x-tn-user"]);
    const statuses = responseStatuses(schema);
    for (const status of [200, 400, 401, 403, 409, 413, 415, 429, 500]) expect(statuses).toContain(status);
    const response = schema.response as Record<number, { content: Record<string, { schema: unknown }> }>;
    for (const status of [400, 401, 403, 409, 413, 415, 429]) {
      expect(response[status]?.content["application/json"]?.schema).toBe(ApiError);
    }
    expect(schema.security).toEqual([{ session: [] }]);
  });

  it("declared headers merge with the pin headers (session) and stand alone (public)", () => {
    const session = routeSchema({
      operationId: "m2HeadersSession",
      summary: "Header doc",
      description: DESC,
      tags: ["me"],
      auth: "session",
      body: Body,
      headers: IfMatchHeaders,
      response: RESPONSE,
      errors: [],
    });
    expect(headerNames(session)).toEqual(["x-tn-account", "x-tn-user", "if-match"]);
    const open = routeSchema({
      operationId: "m2HeadersPublic",
      summary: "Header doc",
      description: DESC,
      tags: ["me"],
      auth: "public",
      method: "POST",
      headers: IfMatchHeaders,
      response: RESPONSE,
      errors: [],
    });
    expect(headerNames(open)).toEqual(["if-match"]);
    expect(responseStatuses(open)).toContain(400);
  });

  it("session GET: pin errors but no 415/413", () => {
    const schema = routeSchema({
      operationId: "m2SessionGet",
      summary: "Session get",
      description: DESC,
      tags: ["me"],
      auth: "session",
      response: RESPONSE,
      errors: [],
    });
    const statuses = responseStatuses(schema);
    expect(statuses).toEqual(expect.arrayContaining([401, 409, 429]));
    expect(statuses).not.toContain(415);
    expect(statuses).not.toContain(413);
  });

  it("device: session security, no pin params or account errors", () => {
    const schema = routeSchema({
      operationId: "m2DeviceGet",
      summary: "Device get",
      description: DESC,
      tags: ["accounts"],
      auth: "device",
      response: RESPONSE,
      errors: [],
    });
    expect(headerNames(schema)).toEqual([]);
    expect(schema.security).toEqual([{ session: [] }]);
    expect(responseStatuses(schema)).not.toContain(409);
  });

  it("public GET: no security, still 429", () => {
    const schema = routeSchema({
      operationId: "m2PublicGet",
      summary: "Public get",
      description: DESC,
      tags: ["ops"],
      auth: "public",
      response: RESPONSE,
      errors: [],
    });
    expect(schema.security).toEqual([]);
    expect(responseStatuses(schema)).toEqual(expect.arrayContaining([429, 500]));
    expect(responseStatuses(schema)).not.toContain(401);
  });

  it("explicit method makes a bodiless route non-GET", () => {
    const schema = routeSchema({
      operationId: "m2BodilessDelete",
      summary: "Bodiless delete",
      description: DESC,
      tags: ["me"],
      auth: "session",
      method: "DELETE",
      response: { status: 204, description: "Removed" },
      errors: [],
    });
    expect(responseStatuses(schema)).toEqual(expect.arrayContaining([204, 403, 413, 415]));
  });

  it("302 doc: accepted, Location header documented, Redirect body, no example", () => {
    const schema = routeSchema({
      operationId: "m2Redirect",
      summary: "Redirect",
      description: DESC,
      tags: ["accounts"],
      auth: "public",
      response: { status: 302, description: "Back to the app" },
      errors: [],
    });
    const response = schema.response as Record<
      number,
      { headers?: Record<string, unknown>; content?: Record<string, { schema: unknown }> }
    >;
    expect(response[302]?.headers).toHaveProperty("Location");
    // The contracts' schema itself (one `Redirect` per concept), not a local copy.
    expect(response[302]?.content?.["application/json"]?.schema).toBe(Redirect);
  });

  it.each<[RouteAuth]>([["public"], ["device"], ["session"], ["session_or_token"]])("auth %s is accepted", (auth) => {
    expect(() =>
      routeSchema({
        operationId: `m2Auth${auth.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("")}`,
        summary: "Auth",
        description: DESC,
        tags: ["meta"],
        auth,
        response: RESPONSE,
        errors: [],
      }),
    ).not.toThrow();
  });

  it("declares the auth tags", () => {
    for (const tag of ["accounts", "me", "workspaces", "prefs", "ops", "test-only"]) expect(API_TAGS).toHaveProperty(tag);
  });
});
