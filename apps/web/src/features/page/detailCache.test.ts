import { describe, expect, it } from "vitest";
import type { PageDetail, PageId, UserId, WorkspaceId } from "@tn/core/contracts";
import type { PageContext } from "./api.ts";
import { DETAIL_CACHE_CAP, createDetailCache } from "./detailCache.ts";
import type { PageState } from "./storeTypes.ts";

const ctx: PageContext = { account: 0, userId: "u1" as UserId, workspaceId: "w1" as WorkspaceId };
const id = (n: number): PageId => `p${n}` as PageId;
const detailOf = (n: number) => ({ page: { id: id(n) } }) as unknown as PageDetail;
const loaded = (n: number, missing = false) =>
  ({ pageId: id(n), detail: missing ? null : detailOf(n), missing }) as unknown as PageState;

function filled(count: number) {
  const cache = createDetailCache();
  for (let n = 0; n < count; n += 1) cache.record(ctx, loaded(n));
  return cache;
}

describe("detail cache", () => {
  it("evicts the least recently used entry past the cap", () => {
    const cache = filled(DETAIL_CACHE_CAP + 1);
    expect(cache.get(ctx, id(0))).toBeUndefined();
    expect(cache.get(ctx, id(1))).toBeDefined();
    expect(cache.get(ctx, id(DETAIL_CACHE_CAP))).toBeDefined();
  });

  it("counts a get as a use", () => {
    const cache = filled(DETAIL_CACHE_CAP);
    cache.get(ctx, id(0));
    cache.record(ctx, loaded(DETAIL_CACHE_CAP));
    expect(cache.get(ctx, id(0))).toBeDefined();
    expect(cache.get(ctx, id(1))).toBeUndefined();
  });

  it.each([
    ["user", { ...ctx, userId: "u2" as UserId }],
    ["workspace", { ...ctx, workspaceId: "w2" as WorkspaceId }],
  ])("is emptied by another %s", (_name, other) => {
    const cache = filled(1);
    expect(cache.get(other, id(0))).toBeUndefined();
    expect(cache.get(ctx, id(0))).toBeUndefined();
  });

  it("forgets a page recorded as missing", () => {
    const cache = filled(2);
    cache.record(ctx, loaded(0, true));
    expect(cache.get(ctx, id(0))).toBeUndefined();
    expect(cache.get(ctx, id(1))).toBeDefined();
  });
});
