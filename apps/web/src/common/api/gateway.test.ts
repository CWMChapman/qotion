import {
  ACCOUNT_HEADER,
  IF_MATCH_HEADER,
  MUTATION_HEADER,
  USER_HEADER,
  UserId,
  Uuid,
  WorkspaceId,
} from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import type { OutboxItem } from "../offline/db.ts";
import { createAccountDirectory } from "./accounts.ts";
import { createApiClient, type ResponseSchema } from "./client.ts";
import { createGateway, registerQueueableKind, type MutationOp } from "./gateway.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");
const USER_B = UserId.parse("01950000-0000-7000-8000-00000000000b");
const WS_ID = WorkspaceId.parse("01950000-0000-7000-8000-0000000000aa");

const VersionSchema: ResponseSchema<{ version: number }> = {
  parse(data: unknown) {
    if (
      typeof data !== "object" ||
      data === null ||
      typeof (data as { version?: unknown }).version !== "number"
    ) {
      throw new Error("Invalid version response");
    }
    return data as { version: number };
  },
};

describe("createGateway", () => {
  it("accepts frozen MutationOp, mints UUID x-tn-mutation-id when absent, keeps given one, sends if-match, and pins x-tn-user = op.userId", async () => {
    const accounts = createAccountDirectory(async () => ({
      accounts: [
        {
          index: 0,
          userId: USER_A,
          email: "a@example.com",
          name: "A",
          image: null,
        },
      ],
    }));
    await accounts.refresh();

    const captured: Array<{ method: string; url: string; headers: Headers; body: string | null }> = [];
    const fetchMock: typeof globalThis.fetch = async (input, init) => {
      captured.push({
        method: init?.method ?? "GET",
        url: String(input),
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : null,
      });
      return new Response(JSON.stringify({ version: 2 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = createApiClient({ fetch: fetchMock, accounts });
    const gateway = createGateway(client);

    // 1. Mints UUID when clientMutationId absent, pins x-tn-user = op.userId (even if different from slot 0)
    const opMinted: MutationOp = {
      kind: "prefs.put",
      method: "PUT",
      path: "/api/v1/me/prefs",
      body: { theme: { mode: "dark" } },
      account: 0,
      userId: USER_B,
      workspaceId: WS_ID,
      ifMatch: 1,
    };

    const res1 = await gateway.mutate(opMinted, VersionSchema);
    expect(res1).toEqual({ version: 2 });
    expect(captured).toHaveLength(1);

    const first = captured[0]!;
    expect(first.method).toBe("PUT");
    expect(first.url).toBe("/api/v1/me/prefs");
    expect(first.headers.get(ACCOUNT_HEADER)).toBe("0");
    expect(first.headers.get(USER_HEADER)).toBe(USER_B);
    expect(first.headers.get(IF_MATCH_HEADER)).toBe("1");
    expect(Uuid.safeParse(first.headers.get(MUTATION_HEADER)).success).toBe(true);
    expect(first.body).toBe(JSON.stringify({ theme: { mode: "dark" } }));

    // 2. Keeps given clientMutationId when provided
    const givenId = "01950000-0000-7000-8000-111111111111";
    const opGiven: MutationOp = {
      kind: "workspace.update",
      method: "PATCH",
      path: `/api/v1/workspaces/${WS_ID}`,
      body: { name: "Renamed" },
      account: 0,
      userId: USER_A,
      clientMutationId: givenId,
    };

    await gateway.mutate(opGiven, VersionSchema);
    const second = captured[1]!;
    expect(second.headers.get(MUTATION_HEADER)).toBe(givenId);
    expect(second.headers.get(USER_HEADER)).toBe(USER_A);
    expect(second.headers.get(IF_MATCH_HEADER)).toBeNull();
  });

  it("replaces for a queued rename and appends for a queued row patch", async () => {
    const calls: string[] = [];
    const client = createApiClient({ fetch: async () => Promise.reject(new TypeError("offline")), accounts: createAccountDirectory(async () => ({ accounts: [] })) });
    const gateway = createGateway(client, {
      enqueue: async (item) => calls.push(`enqueue ${item.kind}`),
      replaceQueued: async (item) => calls.push(`replace ${item.kind}`),
    });
    registerQueueableKind("database.patchRow");
    const op = { method: "PATCH" as const, account: 0, userId: USER_A, workspaceId: WS_ID, ifMatch: 3 };

    await gateway.mutate({ ...op, kind: "page.title", path: `/api/v1/workspaces/${WS_ID}/pages/p1`, body: { title: "A" } }, VersionSchema);
    await gateway.mutate({ ...op, kind: "database.patchRow", path: `/api/v1/workspaces/${WS_ID}/rows/p1`, body: { props: {} } }, VersionSchema);

    expect(calls).toEqual(["replace page.title", "enqueue database.patchRow"]);
  });

  it("queues an offline page rename with its base version, and refuses other page writes", async () => {
    const queued: OutboxItem[] = [];
    const client = createApiClient({ fetch: async () => Promise.reject(new TypeError("offline")), accounts: createAccountDirectory(async () => ({ accounts: [] })) });
    const gateway = createGateway(client, { replaceQueued: async (item) => queued.push(item) });
    vi.stubGlobal("navigator", { onLine: false });
    const op: MutationOp = {
      kind: "page.title",
      method: "PATCH",
      path: `/api/v1/workspaces/${WS_ID}/pages/p1`,
      body: { title: "New" },
      account: 0,
      userId: USER_A,
      workspaceId: WS_ID,
      ifMatch: 3,
    };

    await expect(gateway.mutate(op, VersionSchema)).resolves.toMatchObject({ status: "queued" });
    expect(queued).toMatchObject([{ kind: "page.title", body: { title: "New" }, baseVersion: 3 }]);
    await expect(gateway.mutate({ ...op, kind: "page.patch", body: { icon: "x" } }, VersionSchema)).rejects.toMatchObject({
      code: "OFFLINE_UNSUPPORTED",
    });
    vi.unstubAllGlobals();
  });
});

describe("offline cover changes", () => {
  it("queues a cover-only page patch under one kind, and refuses a patch that carries more", async () => {
    const queued: OutboxItem[] = [];
    const replaceQueued = async (item: OutboxItem): Promise<number> => queued.push(item);
    const client = { send: vi.fn().mockRejectedValue(new TypeError("offline")) } as never;
    const gateway = createGateway(client, { replaceQueued });
    const op: MutationOp = {
      kind: "database.setRowCover",
      method: "PATCH",
      path: `/api/v1/workspaces/${WS_ID}/pages/${USER_B}`,
      body: { cover: null },
      account: 0,
      userId: USER_A,
      workspaceId: WS_ID,
    };

    await expect(gateway.mutate(op, VersionSchema)).resolves.toMatchObject({ status: "queued" });
    expect(queued.map((item) => [item.kind, item.baseVersion])).toEqual([["page.cover", null]]);
    await expect(gateway.mutate({ ...op, body: { cover: null, fullWidth: true } }, VersionSchema)).rejects.toThrow();
  });
});
