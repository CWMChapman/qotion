import { describe, expect, it } from "vitest";
import { FetchError } from "./port.ts";
import { createRecordedFetch } from "./recorded.ts";

const decoder = new TextDecoder();

describe("createRecordedFetch", () => {
  it("matches GET by method and url and normalizes response headers", async () => {
    const fetch = createRecordedFetch([
      {
        method: "GET",
        url: "https://api.notion.com/v1/databases/db1",
        status: 200,
        headers: { "Content-Type": "application/json", "X-Request-Id": "req-1" },
        response: { id: "db1" },
      },
    ]);

    const res = await fetch.request({
      method: "GET",
      url: "https://api.notion.com/v1/databases/db1",
      maxBytes: 1024,
      timeoutMs: 1000,
    });

    expect(res.status).toBe(200);
    expect(res.headers).toEqual({ "content-type": "application/json", "x-request-id": "req-1" });
    expect(JSON.parse(decoder.decode(res.body))).toEqual({ id: "db1" });
  });

  it("matches POST with canonical JSON body regardless of key order", async () => {
    const fetch = createRecordedFetch([
      {
        method: "POST",
        url: "https://api.notion.com/v1/data_sources/ds1/query",
        body: { page_size: 100, start_cursor: "c1", filter: { b: 2, a: 1 } },
        status: 200,
        response: { results: ["row1"] },
      },
    ]);

    const res = await fetch.request({
      method: "POST",
      url: "https://api.notion.com/v1/data_sources/ds1/query",
      body: JSON.stringify({ filter: { a: 1, b: 2 }, start_cursor: "c1", page_size: 100 }),
      maxBytes: 1024,
      timeoutMs: 1000,
    });

    expect(res.status).toBe(200);
    expect(JSON.parse(decoder.decode(res.body))).toEqual({ results: ["row1"] });
  });

  it("consumes matching entries in order for retry sequences", async () => {
    const fetch = createRecordedFetch([
      {
        method: "POST",
        url: "https://api.notion.com/v1/data_sources/ds1/query",
        body: { page_size: 100 },
        status: 429,
        headers: { "Retry-After": "1" },
        response: { code: "rate_limited" },
      },
      {
        method: "POST",
        url: "https://api.notion.com/v1/data_sources/ds1/query",
        body: { page_size: 100 },
        status: 200,
        response: { results: [] },
      },
    ]);

    const first = await fetch.request({
      method: "POST",
      url: "https://api.notion.com/v1/data_sources/ds1/query",
      body: '{"page_size":100}',
      maxBytes: 1024,
      timeoutMs: 1000,
    });
    expect(first.status).toBe(429);

    const second = await fetch.request({
      method: "POST",
      url: "https://api.notion.com/v1/data_sources/ds1/query",
      body: '{"page_size":100}',
      maxBytes: 1024,
      timeoutMs: 1000,
    });
    expect(second.status).toBe(200);
  });

  it("throws FETCH_FAILED naming the url when unmatched", async () => {
    const fetch = createRecordedFetch([]);
    const url = "https://api.notion.com/v1/databases/missing";

    await expect(
      fetch.request({ method: "GET", url, maxBytes: 1024, timeoutMs: 1000 }),
    ).rejects.toMatchObject({
      name: "FetchError",
      code: "FETCH_FAILED",
      message: expect.stringContaining(url),
    });

    try {
      await fetch.request({ method: "GET", url, maxBytes: 1024, timeoutMs: 1000 });
    } catch (err) {
      expect(err).toBeInstanceOf(FetchError);
    }
  });

  it("throws FETCH_TOO_LARGE when response exceeds maxBytes", async () => {
    const fetch = createRecordedFetch([
      {
        method: "GET",
        url: "https://api.notion.com/v1/big",
        status: 200,
        response: { data: "x".repeat(200) },
      },
    ]);

    await expect(
      fetch.request({ method: "GET", url: "https://api.notion.com/v1/big", maxBytes: 10, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: "FETCH_TOO_LARGE" });
  });
});
