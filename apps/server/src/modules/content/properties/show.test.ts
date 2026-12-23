import { describe, expect, it, vi } from "vitest";
import type { CollectionId, PropertyId } from "@tn/core/contracts";
import { AppError } from "../../../errors.ts";
import { createShownProperty, showInTableViews, type ShowInViewsDeps } from "./show.ts";

const view = (id: string, type: string, visible: string[]) => ({ version: 3, config: { id, type, visible } });
const input = { collectionId: "c" as CollectionId, propertyId: "new" as PropertyId };

function deps(update: ShowInViewsDeps["views"]["update"]): ShowInViewsDeps {
  const views = [view("t", "table", ["name"]), view("b", "board", ["name"]), view("t2", "table", ["name", "new"])];
  return { collections: { get: async () => ({ views }) as never }, views: { update } };
}

describe("a property added through the API", () => {
  it("joins only the table views that lack it", async () => {
    const update = vi.fn(async () => undefined);
    await showInTableViews(deps(update), () => ({}) as never, input);
    expect(update.mock.calls).toEqual([[{}, { id: "t", ifMatch: 3, config: { id: "t", type: "table", visible: ["name", "new"] } }]]);
  });

  it("never fails a committed create: a stale view is left, other errors are reported", async () => {
    const stale = deps(async () => Promise.reject(new AppError("STALE_VERSION")));
    await expect(showInTableViews(stale, () => ({}) as never, input)).resolves.toBeUndefined();
    const onShowError = vi.fn();
    const denied = { ...deps(async () => Promise.reject(new AppError("FORBIDDEN"))), onShowError };
    const created = { property: { def: { id: "new" } } } as never;
    const properties = { create: async () => created };
    await expect(createShownProperty({ ...denied, properties }, { ctx: {} as never, nextCtx: () => ({}) as never }, input as never)).resolves.toBe(created);
    const gone = { ...denied, collections: { get: async () => Promise.reject(new AppError("NOT_FOUND")) } };
    await expect(showInTableViews(gone, () => ({}) as never, input)).resolves.toBeUndefined();
    expect(onShowError).toHaveBeenCalledTimes(2);
  });

  it("writes no view when the create is a replay, so a column hidden since stays hidden", async () => {
    const update = vi.fn(async () => undefined);
    const created = { property: { def: { id: "new" } } } as never;
    const properties = { create: async (_ctx: unknown, body: { onReplay?: () => void }) => (body.onReplay?.(), created) };
    await expect(createShownProperty({ ...deps(update), properties }, { ctx: {} as never, nextCtx: () => ({}) as never }, input as never)).resolves.toBe(created);
    expect(update).not.toHaveBeenCalled();
  });
});
