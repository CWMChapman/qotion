import "fake-indexeddb/auto";
import { type RowId, UserId, WorkspaceId } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAccountDirectory } from "../api/accounts.ts";
import { createApiClient, type ApiClient, type HttpMethod, type ResponseSchema, type SendOptions } from "../api/client.ts";
import { ApiError } from "../api/errors.ts";
import { createGateway } from "../api/gateway.ts";
import { closeUserResources, getUserDb } from "./db.ts";
import { OFFLINE_UNSUPPORTED, isOfflineError } from "./errors.ts";
import { startOutboxFlusher } from "./flush.ts";
import { enqueue, list, remove, replaceQueued } from "./outbox.ts";
import { getPending } from "./pending.ts";

const USER_A = UserId.parse("01950000-0000-7000-8000-00000000000a");
const WS_1 = WorkspaceId.parse("01950000-0000-7000-8000-000000000011");
const ROW_R = "01950000-0000-7000-8000-000000000099" as RowId;
const AT = "2026-12-09T10:00:00.000Z";

function makeAccountDir() {
  return createAccountDirectory(async () => ({
    accounts: [{ index: 0, userId: USER_A, email: "a@example.com", name: "A", image: null }],
  }));
}

describe("outbox flush", () => {
  afterEach(async () => {
    for (const entry of await list(USER_A)) await remove(USER_A, entry.seq);
    await closeUserResources(USER_A);
  });

  it("handles 404 -> remove + addFailed, 503 -> keep + backoff retry, FIFO order across 3 items, and closeUserResources stop", async () => {
    const baseItem = {
      v: 1 as const,
      userId: USER_A,
      workspaceId: WS_1,
      accountIndex: 0,
      kind: "database.patchRow",
      method: "PATCH" as const,
      path: `/api/v1/workspaces/${WS_1}/rows/${ROW_R}`,
      body: { props: {} },
      baseVersion: 1,
      createdAt: AT,
    };
    await enqueue({ ...baseItem, clientMutationId: "m1" });
    await enqueue({ ...baseItem, clientMutationId: "m2" });
    await enqueue({ ...baseItem, clientMutationId: "m3" });

    const sentOrder: string[] = [];
    let m2Attempts = 0;
    const client: Pick<ApiClient, "send"> = {
      async send<T>(...args: [HttpMethod, string, unknown, ResponseSchema<T>, SendOptions]): Promise<T> {
        const [, , , schema, opts] = args;
        sentOrder.push(opts.clientMutationId ?? "");
        if (opts.clientMutationId === "m1") {
          throw new ApiError("NOT_FOUND", "Row missing", { status: 404 });
        }
        if (opts.clientMutationId === "m2" && m2Attempts++ === 0) {
          throw new ApiError("UNAVAILABLE", "Try again", { status: 503 });
        }
        return schema.parse({ overwrote: [] });
      },
    };

    const timers: Array<{ fn: () => void; ms: number }> = [];
    const flusher = startOutboxFlusher({
      client,
      userIds: [USER_A],
      now: () => AT,
      setTimeout: (fn, ms) => {
        timers.push({ fn, ms });
        return timers.length as unknown as ReturnType<typeof globalThis.setTimeout>;
      },
      clearTimeout: () => {},
    });

    const failedBefore = getPending().failed.length;
    await flusher.flushNow();

    expect(sentOrder).toEqual(["m1", "m2"]);
    expect(getPending().failed).toHaveLength(failedBefore + 1);
    expect(getPending().failed.at(-1)?.code).toBe("NOT_FOUND");
    expect((await list(USER_A)).map((e) => e.item.clientMutationId)).toEqual(["m2", "m3"]);
    expect(timers).toHaveLength(1);
    expect(timers[0]?.ms).toBe(1_000);

    // Trigger backoff tick -> m2 succeeds, m3 succeeds in FIFO order
    timers[0]?.fn();
    await vi.waitFor(async () => {
      expect(await list(USER_A)).toHaveLength(0);
    });
    expect(sentOrder).toEqual(["m1", "m2", "m2", "m3"]);

    // closeUserResources stops the flusher so future flushNow does not touch the DB
    await enqueue({ ...baseItem, clientMutationId: "m4" });
    await closeUserResources(USER_A);
    await flusher.flushNow();
    expect(sentOrder).toEqual(["m1", "m2", "m2", "m3"]);
    flusher.stop();
  });

  it("throws OFFLINE_UNSUPPORTED for offline page.create", async () => {
    const accounts = makeAccountDir();
    await accounts.refresh();
    const client = createApiClient({
      accounts,
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const gateway = createGateway(client);

    await expect(
      gateway.mutate(
        {
          kind: "page.create",
          method: "POST",
          path: `/api/v1/workspaces/${WS_1}/pages`,
          body: { title: "Offline" },
          account: 0,
          userId: USER_A,
          workspaceId: WS_1,
        },
        { parse: (d) => d },
      ),
    ).rejects.toSatisfy((err: unknown) => isOfflineError(err) && err.code === OFFLINE_UNSUPPORTED);
  });
  it("drops an op rejected for a trashed page into failed, so it stops counting as pending", async () => {
    const op = {
      v: 1 as const,
      userId: USER_A,
      workspaceId: WS_1,
      accountIndex: 0,
      kind: "database.patchRow",
      method: "PATCH" as const,
      path: `/api/v1/workspaces/${WS_1}/rows/trashed`,
      body: { props: {} },
      baseVersion: 1,
      createdAt: AT,
    };
    await enqueue({ ...op, clientMutationId: "t1" });
    const client: Pick<ApiClient, "send"> = {
      async send<T>(): Promise<T> {
        throw new ApiError("PAGE_TRASHED", "Page trashed", { status: 409 });
      },
    };
    const flusher = startOutboxFlusher({ client, userIds: [USER_A] });
    const failedHere = () => getPending().failed.filter((f) => f.path === op.path);

    await flusher.flushNow();
    expect(await list(USER_A)).toEqual([]);
    expect(getPending().outbox).toBe(0);
    expect(failedHere().map((f) => f.code)).toEqual(["PAGE_TRASHED"]);
    const stored = await (await getUserDb(USER_A)).get("failed", "t1");
    expect(stored).toMatchObject({ code: "PAGE_TRASHED", method: "PATCH", body: { props: {} }, accountIndex: 0 });
    flusher.stop();
  });

  it("does not park the user's rename because of their own row patches to the same page", async () => {
    const id = "own-row";
    const base = { v: 1 as const, userId: USER_A, workspaceId: WS_1, accountIndex: 0, method: "PATCH" as const, createdAt: AT };
    const patch = { ...base, kind: "database.patchRow", path: `/api/v1/workspaces/${WS_1}/rows/${id}`, body: { props: {} }, baseVersion: 4 };
    const rename = { ...base, kind: "page.title", path: `/api/v1/workspaces/${WS_1}/pages/${id}`, body: { title: "New" }, baseVersion: 4 };
    await enqueue({ ...patch, clientMutationId: "p1" });
    await enqueue({ ...patch, clientMutationId: "p2" });
    await replaceQueued({ ...rename, clientMutationId: "r1" });

    // Like the server: a row patch always lands, a rename needs the current version.
    let version = 4;
    const sent: Array<number | undefined> = [];
    let during: Promise<number> | undefined;
    const client: Pick<ApiClient, "send"> = {
      async send<T>(...[, path, , schema, opts]: [HttpMethod, string, unknown, ResponseSchema<T>, SendOptions]): Promise<T> {
        if (!path.includes("/pages/")) return schema.parse({ version: ++version, overwrote: [] });
        if (opts.ifMatch !== version) throw new ApiError("STALE_VERSION", "stale", { status: 409 });
        sent.push(opts.ifMatch);
        // A newer rename arrives while this one is on the wire, still edited from the old version.
        during ??= replaceQueued({ ...rename, clientMutationId: "r2" });
        return schema.parse({ page: { version: ++version } });
      },
    };
    const flusher = startOutboxFlusher({ client, userIds: [USER_A] });
    const failedBefore = getPending().failed.length;

    await flusher.flushNow();
    await during;
    await flusher.flushNow();

    expect(sent).toEqual([6, 7]);
    expect(await list(USER_A)).toEqual([]);
    expect(getPending().failed).toHaveLength(failedBefore);
    flusher.stop();
  });
});

