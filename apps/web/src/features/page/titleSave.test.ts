// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { PageId } from "@tn/core/contracts";
import { ApiError } from "../../common/api/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import { heldTitle } from "./titleOffline.ts";
import { commitTitle, type Internals } from "./titleSave.ts";

const pageId = "p1" as PageId;

const queuedResult = { status: "queued" as const, clientMutationId: "m1" };

function makeInternals(id: PageId, patchTitle: unknown): Internals {
  return {
    api: { get: async () => ({ page: { version: 1 } }), patchTitle },
    newId: () => "m1",
    listeners: new Set(),
    state: { pageId: id, detail: { page: { title: "Typed", version: 1 } }, draftTitle: "Typed", recent: [] },
    ctx: { userId: "u1" },
    savedTitle: "Old",
    pendingSave: null,
    inFlight: null,
  } as unknown as Internals;
}

describe("commitTitle offline", () => {
  it("keeps the draft on a queued result, sets no error and says it once", async () => {
    const internals = makeInternals(pageId, vi.fn(async () => queuedResult));

    await commitTitle(internals, { pageId, title: "Typed", ifMatch: 1 });
    await commitTitle(internals, { pageId, title: "Typed", ifMatch: 1 });

    expect(internals.state).toMatchObject({ draftTitle: "Typed", saving: false, error: null });
    expect(internals.savedTitle).toBe("Typed");
    expect(heldTitle(pageId)).toBe("Typed");
    expect(toastStore.getState().map((t) => t.message)).toEqual([
      "You're offline. The title will be saved when you reconnect.",
    ]);
  });

  it("queues through the gateway when the 409 rebase cannot reach the server", async () => {
    const id = "p2" as PageId;
    const patchTitle = vi.fn(async () => queuedResult);
    const internals = makeInternals(id, patchTitle);
    internals.api.get = async () => {
      throw new ApiError("NETWORK", "unreachable", { status: 0 });
    };

    await commitTitle(internals, { pageId: id, title: "Typed", ifMatch: 1 }, {
      send: async () => {
        throw new ApiError("VERSION_CONFLICT", "stale", { status: 409 });
      },
    });

    expect(patchTitle).toHaveBeenCalledWith(expect.objectContaining({ ifMatch: 1 }));
    expect(heldTitle(id)).toBe("Typed");
  });
});

describe("commitTitle against a newer version", () => {
  const stale = async (): Promise<never> => {
    throw new ApiError("STALE_VERSION", "stale", { status: 409 });
  };
  const fresh = (title: string) => async () => ({ page: { title, version: 2 } }) as never;

  it("resends when another field moved the version", async () => {
    const id = "p3" as PageId;
    const patchTitle = vi.fn(async () => queuedResult);
    const internals = makeInternals(id, patchTitle);
    internals.api.get = fresh("Old");

    await commitTitle(internals, { pageId: id, title: "Typed", ifMatch: 1 }, { send: stale });

    expect(patchTitle).toHaveBeenCalledWith(expect.objectContaining({ title: "Typed", ifMatch: 2 }));
  });

  it("keeps someone else's rename, and sends the user's only on 'Use mine'", async () => {
    toastStore.clear();
    const id = "p4" as PageId;
    const patchTitle = vi.fn(async () => queuedResult);
    const internals = makeInternals(id, patchTitle);
    internals.api.get = fresh("Theirs");

    await commitTitle(internals, { pageId: id, title: "Typed", ifMatch: 1 }, { send: stale });

    expect(patchTitle).not.toHaveBeenCalled();
    expect(internals.state.draftTitle).toBe("Theirs");
    const toast = toastStore.getState()[0];
    expect(toast?.message).toBe("Someone renamed this page to “Theirs”. Your title “Typed” wasn't saved.");
    await toast?.action?.onAction();
    expect(patchTitle).toHaveBeenCalledWith(expect.objectContaining({ title: "Typed", ifMatch: 2 }));
  });

  it("sends 'Use mine' with the page's own context after the user has left it", async () => {
    toastStore.clear();
    const id = "p5" as PageId;
    const patchTitle = vi.fn(async () => queuedResult);
    const internals = makeInternals(id, patchTitle);
    const ctx = internals.ctx;
    internals.api.get = fresh("Theirs");
    await commitTitle(internals, { pageId: id, title: "Typed", ifMatch: 1 }, { send: stale });

    // The store was reset.
    internals.ctx = null;
    internals.savedTitle = "";
    internals.state = { ...internals.state, pageId: null, detail: null, draftTitle: null, saving: false };
    await toastStore.getState()[0]?.action?.onAction();

    expect(patchTitle).toHaveBeenCalledWith(expect.objectContaining({ ctx, pageId: id, title: "Typed", ifMatch: 2 }));
    expect(internals.state.saving).toBe(false);
    expect(internals.inFlight).toBeNull();
  });

  it("re-reads and yields when the retry after an offline send gets a 409", async () => {
    toastStore.clear();
    const id = "p6" as PageId;
    const patchTitle = vi.fn(stale);
    const internals = makeInternals(id, patchTitle);
    const get = vi.fn(fresh("Theirs"));
    internals.api.get = get;

    await commitTitle(internals, { pageId: id, title: "Typed", ifMatch: 1 }, {
      send: async () => {
        throw new ApiError("NETWORK", "unreachable", { status: 0 });
      },
    });

    expect(patchTitle).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(1);
    expect(internals.state.draftTitle).toBe("Theirs");
    expect(toastStore.getState()[0]?.action?.label).toBe("Use mine");
  });
});
