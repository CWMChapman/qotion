import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  bundles: new Map<string, unknown>(),
  duplicate: vi.fn(),
  load: vi.fn(),
}));
vi.mock("../database/index.ts", () => ({
  databaseStore: { getState: () => ({}) },
  databaseSelectors: { bundle: (_s: unknown, id: string) => db.bundles.get(id) },
  databaseActions: { duplicateCollection: db.duplicate, loadCollection: db.load },
}));

const { withCopiedDatabases } = await import("./duplicateDatabases.ts");

const [PAGE, DB, COPY, VIEW, LINKED, COPY_VIEW] = [1, 2, 3, 4, 5, 6].map((n) => `01950000-0000-7000-8000-00000000000${n}`) as [string, string, string, string, string, string];
const bundle = (parentPageId: string, views: [string, string | null][]) => ({
  collection: { isInline: true, parentPageId },
  views: views.map(([id, hostPageId]) => ({ hostPageId, config: { id } })),
});
const block = (viewId: string) => ({ type: "databaseView", props: { databaseId: DB, viewId }, children: [] });

describe("withCopiedDatabases", () => {
  beforeEach(() => {
    db.duplicate.mockReset().mockResolvedValue(COPY);
    db.bundles.set(DB, bundle(PAGE, [[VIEW, null], [LINKED, PAGE]]));
    db.bundles.set(COPY, bundle(PAGE, [[COPY_VIEW, null]]));
  });

  it("copies the page's own inline database, also when it is nested in another block", async () => {
    const out = await withCopiedDatabases(PAGE, [{ type: "paragraph", props: {}, children: [block(VIEW)] }]);
    expect(out?.[0]?.children[0]?.props).toEqual({ databaseId: COPY, viewId: COPY_VIEW });
    expect(db.duplicate).toHaveBeenCalledWith(DB, { forBlock: true });
  });

  it("keeps a linked view, and a database of another page, pointing at the same database", async () => {
    expect((await withCopiedDatabases(PAGE, [block(LINKED)]))?.[0]?.props).toEqual({ databaseId: DB, viewId: LINKED });
    db.bundles.set(DB, bundle(COPY, [[VIEW, null]]));
    expect((await withCopiedDatabases(PAGE, [block(VIEW)]))?.[0]?.props).toEqual({ databaseId: DB, viewId: VIEW });
    expect(db.duplicate).not.toHaveBeenCalled();
  });

  it("gives up, rather than share the database, when the copy fails", async () => {
    db.duplicate.mockResolvedValue(null);
    expect(await withCopiedDatabases(PAGE, [block(VIEW)])).toBeNull();
  });

  it("shares an unloaded database only when it is definitely not there, never after a failed load", async () => {
    db.bundles.delete(DB);
    db.load.mockResolvedValue("not_found");
    expect((await withCopiedDatabases(PAGE, [block(VIEW)]))?.[0]?.props).toEqual({ databaseId: DB, viewId: VIEW });
    // A network error or 5xx leaves the status as it was, while the browser still reports online.
    db.load.mockResolvedValue("loading");
    expect(await withCopiedDatabases(PAGE, [block(VIEW)])).toBeNull();
  });
});
