// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { PageDetail, PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import type { PageContext } from "./api.ts";
import { createDetailCache } from "./detailCache.ts";
import { runLoad } from "./pageLoad.ts";
import { applyDraft, type Internals } from "./titleState.ts";

const ctx: PageContext = { account: 0, userId: "u1" as UserId, workspaceId: "w1" as WorkspaceId };
const pageId = "p1" as PageId;
const detail = (title: string, version: number) => ({ page: { id: pageId, title, version } }) as unknown as PageDetail;

/** A store whose cache holds "Cached" (version 2) and whose GET is settled by the test. */
function cachedLoad() {
  let resolve!: (value: PageDetail) => void;
  let reject!: (reason: unknown) => void;
  const response = new Promise<PageDetail>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  const internals = {
    api: { get: () => response },
    listeners: new Set(),
    state: { pageId: null, detail: null, draftTitle: null, recent: [] },
    ctx: null,
    savedTitle: "",
    pendingSave: null,
    inFlight: null,
    requestSeq: 0,
  } as unknown as Internals;
  const cache = createDetailCache();
  cache.record(ctx, { ...internals.state, pageId, detail: detail("Cached", 2) });
  const loaded = runLoad(internals, { pageId, ctx, cache });
  return { internals, loaded, resolve, reject };
}

describe("runLoad over a cached page", () => {
  it("shows the cached detail at once while revalidating", async () => {
    const { internals, loaded, resolve } = cachedLoad();
    expect(internals.state).toMatchObject({ detail: detail("Cached", 2), draftTitle: "Cached", loading: true });
    resolve(detail("Fresh", 3));
    await loaded;
    expect(internals.state).toMatchObject({ detail: detail("Fresh", 3), draftTitle: "Fresh", loading: false });
  });

  it("keeps the shown detail when the read is older", async () => {
    const { internals, loaded, resolve } = cachedLoad();
    resolve(detail("Old", 1));
    await loaded;
    expect(internals.state).toMatchObject({ detail: detail("Cached", 2), draftTitle: "Cached", loading: false });
  });

  it("keeps a title typed while the read was in flight", async () => {
    const { internals, loaded, resolve } = cachedLoad();
    applyDraft(internals, "Typed");
    internals.pendingSave = { pageId, title: "Typed", ifMatch: 2 };
    resolve(detail("Fresh", 3));
    await loaded;
    expect(internals.state).toMatchObject({ detail: detail("Typed", 3), draftTitle: "Typed" });
  });

  it("keeps the cached detail on a failure other than 404", async () => {
    const { internals, loaded, reject } = cachedLoad();
    reject(new Error("boom"));
    await loaded;
    expect(internals.state).toMatchObject({ detail: detail("Cached", 2), loading: false, missing: false, error: "boom" });
  });

  it("clears the page on a 404", async () => {
    const { internals, loaded, reject } = cachedLoad();
    reject(Object.assign(Object.create(ApiError.prototype) as ApiError, { status: 404 }));
    await loaded;
    expect(internals.state).toMatchObject({ detail: null, draftTitle: null, loading: false, missing: true, error: null });
  });
});
