import type { PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import type { SocketEventHandler } from "../../../common/realtime/index.ts";
import { createUnlistedStore, type UnlistedPage } from "./unlistedStore.ts";

const scope = { account: 0, userId: "u" as UserId, workspaceId: "w" as WorkspaceId };
const id = "p1" as PageId;

describe("unlisted page store", () => {
  it("shares one request and socket subscription between chips, and reloads once per event", async () => {
    let value: UnlistedPage = { gone: false, title: "Row", icon: null };
    let emit: SocketEventHandler = () => {};
    const off = vi.fn();
    const load = vi.fn(async () => value);
    const subscribe = vi.fn((_: unknown, handler: SocketEventHandler) => {
      emit = handler;
      return off;
    });
    const store = createUnlistedStore({ load, subscribe });
    const offs = [store.subscribe(scope, id, vi.fn()), store.subscribe(scope, id, vi.fn())];
    await vi.waitFor(() => expect(store.get(scope, id)).toEqual(value));
    expect(load).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);

    value = { gone: true };
    emit({ type: "event", event: "page.trashed", pageIds: [id] } as unknown as Parameters<SocketEventHandler>[0]);
    await vi.waitFor(() => expect(store.get(scope, id)).toEqual({ gone: true }));
    expect(load).toHaveBeenCalledTimes(2);

    for (const unsubscribe of offs) unsubscribe();
    expect(off).toHaveBeenCalledTimes(1);
  });
});
