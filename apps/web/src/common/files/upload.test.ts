import { ACCOUNT_HEADER, USER_HEADER, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, configureApi } from "../api/index.ts";
import { reportUnreachable, resetConnectivity } from "../offline/connectivity.ts";
import { toastStore } from "../ui/index.ts";
import { uploadFile } from "./upload.ts";

const USER = UserId.parse("01950000-0000-7000-8000-00000000000a");
const WS = WorkspaceId.parse("01950000-0000-7000-8000-0000000000aa");
const PAGE = "01950000-0000-7000-8000-000000000030";
const FILE_ID = "01950000-0000-7000-8000-000000000040";
const UPLOAD_URL = `/api/v1/files/${FILE_ID}/content?token=abc`;
const BASE = `/api/v1/workspaces/${WS}/files`;

interface Call {
  method: string;
  url: string;
  headers: Headers;
  body: unknown;
}

function meta(status: string): unknown {
  return {
    file: { id: FILE_ID, pageId: PAGE, name: "a.png", mime: "image/png", size: 3, status, url: `/api/v1/files/${FILE_ID}` },
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const ACCOUNTS = { accounts: [{ index: 0, userId: USER, email: "a@example.com", name: "A", image: null }] };
const TOO_LARGE = { error: { code: "FILE_TOO_LARGE", message: "too large", requestId: "r1" } };
const NOT_FOUND = { error: { code: "NOT_FOUND", message: "no route", requestId: "r2" } };

function createResponse(tooLarge: boolean): Response {
  if (tooLarge) return json(TOO_LARGE, 413);
  const created = meta("pending") as { file: unknown };
  const headers = { "Content-Type": "application/octet-stream" };
  const upload = { method: "PUT", url: UPLOAD_URL, headers, expiresAt: "2026-12-09T11:15:00.000Z" };
  return json({ file: created.file, upload }, 201);
}

/** Scripted fake: `metaStatuses` are served by successive GETs of the file meta. */
function fakeServer(opts: { createStatus?: number; metaStatuses?: string[] }): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const statuses = [...(opts.metaStatuses ?? [])];
  const routes: Record<string, () => Response> = {
    "GET /api/v1/accounts": () => json(ACCOUNTS),
    [`POST ${BASE}`]: () => createResponse(opts.createStatus === 413),
    [`PUT ${UPLOAD_URL}`]: () => new Response(null, { status: 204 }),
    [`POST ${BASE}/${FILE_ID}/complete`]: () => json(meta("processing")),
    [`GET ${BASE}/${FILE_ID}`]: () => json(meta(statuses.shift() ?? "ready")),
  };
  const fake: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, headers: new Headers(init?.headers), body: init?.body });
    return routes[`${method} ${url}`]?.() ?? json(NOT_FOUND, 404);
  };
  return { fetch: fake, calls };
}

const FILE = new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });
const INPUT = { workspaceId: WS, pageId: PAGE, file: FILE, account: 0, userId: USER };

describe("uploadFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    toastStore.clear();
    resetConnectivity();
  });

  it("creates, PUTs with only the returned headers, completes, then polls until ready", async () => {
    const server = fakeServer({ metaStatuses: ["processing", "ready"] });
    configureApi({ fetch: server.fetch });
    const waits: number[] = [];
    const url = await uploadFile(INPUT, {
      fetch: server.fetch,
      wait: async (ms) => {
        waits.push(ms);
      },
    });

    expect(url).toBe(`/api/v1/files/${FILE_ID}`);
    const api = server.calls.filter((c) => c.url !== "/api/v1/accounts");
    expect(api.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${BASE}`,
      `PUT ${UPLOAD_URL}`,
      `POST ${BASE}/${FILE_ID}/complete`,
      `GET ${BASE}/${FILE_ID}`,
      `GET ${BASE}/${FILE_ID}`,
    ]);
    const create = api[0]!;
    expect(JSON.parse(String(create.body))).toEqual({ pageId: PAGE, name: "a.png", mime: "image/png", size: 3 });
    expect(JSON.parse(String(create.body))).not.toHaveProperty("clientMutationId");
    expect(create.headers.get(ACCOUNT_HEADER)).toBe("0");
    expect(create.headers.get(USER_HEADER)).toBe(USER);

    const put = api[1]!;
    expect([...put.headers.keys()]).toEqual(["content-type"]);
    expect(put.headers.get("content-type")).toBe("application/octet-stream");
    expect(waits).toEqual([500, 500]);
  });

  it("surfaces FILE_TOO_LARGE from create and never PUTs", async () => {
    const server = fakeServer({ createStatus: 413 });
    configureApi({ fetch: server.fetch });
    const error: unknown = await uploadFile(INPUT, { fetch: server.fetch, wait: async () => undefined }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: "FILE_TOO_LARGE", status: 413 });
    expect(server.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("fails with TIMEOUT when processing outlasts 30 s", async () => {
    const server = fakeServer({ metaStatuses: Array.from({ length: 100 }, () => "processing") });
    configureApi({ fetch: server.fetch });
    const error: unknown = await uploadFile(INPUT, { fetch: server.fetch, wait: async () => undefined }).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "TIMEOUT" });
    expect(server.calls.filter((c) => c.method === "GET" && c.url !== "/api/v1/accounts")).toHaveLength(60);
  });

  it("offline: says why in one toast and never fetches", async () => {
    const server = fakeServer({});
    configureApi({ fetch: server.fetch });
    vi.stubGlobal("navigator", { onLine: false });
    const message = "You're offline — uploading needs a connection";

    await expect(uploadFile(INPUT, { fetch: server.fetch })).rejects.toThrow(message);
    expect(toastStore.getState().map((t) => t.message)).toEqual([message]);
    expect(server.calls).toEqual([]);
  });

  it("server unreachable with the browser online: same reason, no fetch", async () => {
    const server = fakeServer({});
    configureApi({ fetch: server.fetch });
    for (let i = 0; i < 3; i++) reportUnreachable("http");

    const message = "You're offline — uploading needs a connection";

    await expect(uploadFile(INPUT, { fetch: server.fetch })).rejects.toThrow(message);
    expect(toastStore.getState().map((t) => t.message)).toEqual([message]);
    expect(server.calls).toEqual([]);
  });

  it("a connection dropped during the PUT gives the same reason", async () => {
    const server = fakeServer({});
    configureApi({ fetch: server.fetch });
    const dropped: typeof fetch = async () => {
      throw new TypeError("Failed to fetch");
    };

    const message = "You're offline — uploading needs a connection";

    await expect(uploadFile(INPUT, { fetch: dropped })).rejects.toThrow(message);
    expect(toastStore.getState().map((t) => t.message)).toEqual([message]);
    expect(server.calls.some((c) => c.method === "POST" && c.url.endsWith("/files"))).toBe(true);
  });
});
