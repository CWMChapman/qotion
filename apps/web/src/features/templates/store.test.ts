import { ListPageTemplatesResponse, PageId, PageResponse, PageTemplateId, TeamId, UserId, WorkspaceId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../common/api/index.ts";
import { toastStore } from "../../common/ui/index.ts";
import type { ApplyRequest, TemplatesApi } from "./api.ts";
import { createTemplatesStore } from "./store.ts";

const uuid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ctx = { account: 0, userId: UserId.parse(uuid(1)), workspaceId: WorkspaceId.parse(uuid(2)) };
const to = { teamId: TeamId.parse(uuid(3)), parentPageId: null, afterId: null };
const HABIT = PageTemplateId.parse("habit-tracker");
const NOTES = PageTemplateId.parse("notes-hub");

const page = { id: uuid(9), teamId: to.teamId, title: "Habit tracker" } as unknown as PageResponse["page"];
const template = { id: HABIT, version: 1, title: "Habit tracker", description: "", category: "Personal", icon: "🌱", cover: null, preview: [] };

function setup(answer: () => Promise<PageResponse> = () => Promise.resolve({ page })) {
  const sent: ApplyRequest[] = [];
  const api: TemplatesApi = {
    list: vi.fn(() => Promise.resolve(ListPageTemplatesResponse.parse({ templates: [template] }))),
    apply: (_ctx, request) => {
      sent.push(request);
      return answer();
    },
    isEmpty: () => Promise.resolve(true),
    trash: () => Promise.resolve(),
    restore: () => Promise.resolve(),
  };
  let n = 0;
  const store = createTemplatesStore({ api, newId: () => `m${++n}`, zone: () => "Asia/Tokyo" });
  store.open();
  return { store, api, sent, ids: () => sent.map((request) => request.clientMutationId) };
}

const failing = (error: unknown) => () => Promise.reject(error);
const refused = new ApiError("FORBIDDEN", "no", { status: 403 });
const broken = new ApiError("INTERNAL", "boom", { status: 500 });
const network = new TypeError("Failed to fetch");

describe("templates store", () => {
  it("loads the templates for the user's zone and keeps them while closed", async () => {
    const { store, api } = setup();
    await store.load(ctx);
    expect(api.list).toHaveBeenCalledWith(ctx, "Asia/Tokyo");
    store.close();
    store.open();
    expect(store.getState().templates).toHaveLength(1);
  });

  it("says why nothing loaded, but keeps showing what it has", async () => {
    const { store, api } = setup();
    vi.mocked(api.list).mockRejectedValueOnce(broken);
    await store.load(ctx);
    expect(store.getState().loadError).toBe("Couldn't load the templates.");
    await store.load(ctx);
    vi.mocked(api.list).mockRejectedValueOnce(network);
    await store.load(ctx);
    expect(store.getState()).toMatchObject({ loadError: null, templates: [{ id: HABIT }] });
  });

  it("applies in the user's zone and returns the page", async () => {
    const { store, sent } = setup();
    expect(await store.apply(ctx, HABIT, to)).toEqual({ page, late: false, blank: false });
    expect(sent).toEqual([{ templateId: HABIT, body: { ...to, zone: "Asia/Tokyo" }, clientMutationId: "m1" }]);
    expect(store.getState().applying).toBe(false);
  });

  it("sends one request for a double click", async () => {
    const { store, sent } = setup();
    const both = await Promise.all([store.apply(ctx, HABIT, to), store.apply(ctx, HABIT, to)]);
    expect(both).toEqual([{ page, late: false, blank: false }, null]);
    expect(sent).toHaveLength(1);
  });

  it("stays open with a message when it fails", async () => {
    const { store } = setup(failing(refused));
    expect(await store.apply(ctx, HABIT, to)).toBeNull();
    expect(store.getState()).toMatchObject({ open: true, applying: false, applyError: "You can't add a page there. Pick another place." });
  });

  it.each([["a network failure", network], ["a server error", broken]])("retries %s with the same mutation id", async (_name, error) => {
    const { store, ids } = setup(failing(error));
    await store.apply(ctx, HABIT, to);
    await store.apply(ctx, HABIT, to);
    expect(ids()).toEqual(["m1", "m1"]);
  });

  it("uses a new mutation id after a refusal, another template, another place, a new visit or a success", async () => {
    const afterRefusal = setup(failing(refused));
    await afterRefusal.store.apply(ctx, HABIT, to);
    await afterRefusal.store.apply(ctx, HABIT, to);
    expect(afterRefusal.ids()).toEqual(["m1", "m2"]);

    const { store, ids } = setup(failing(network));
    await store.apply(ctx, HABIT, to);
    await store.apply(ctx, NOTES, to);
    await store.apply(ctx, NOTES, { ...to, teamId: TeamId.parse(uuid(4)) });
    store.close();
    store.open();
    await store.apply(ctx, NOTES, { ...to, teamId: TeamId.parse(uuid(4)) });
    expect(new Set(ids()).size).toBe(4);

    const twice = setup();
    await twice.store.apply(ctx, HABIT, to);
    await twice.store.apply(ctx, HABIT, to);
    expect(twice.ids()).toEqual(["m1", "m2"]);
  });

  it("marks an answer that arrives after the gallery was closed, and leaves the new visit alone", async () => {
    let finish: (value: PageResponse) => void = () => undefined;
    const { store } = setup(() => new Promise((resolve) => (finish = resolve)));
    const pending = store.apply(ctx, HABIT, to);
    store.close();
    store.open();
    finish({ page });
    expect(await pending).toEqual({ page, late: true, blank: false });
    expect(store.getState()).toMatchObject({ open: true, applying: false });
  });

  it("says so when it fails after the gallery was closed", async () => {
    const { store } = setup(failing(network));
    const pending = store.apply(ctx, HABIT, to);
    store.close();
    expect(await pending).toBeNull();
    expect(toastStore.getState().at(-1)?.message).toContain("Couldn't add the template.");
    toastStore.clear();
  });

  it("asks the server about the blank page while the gallery is still open", async () => {
    const { store } = setup();
    store.open({ pageId: PageId.parse(uuid(8)), teamId: to.teamId, parentPageId: null, isBlank: () => true });
    expect(await store.apply(ctx, HABIT, to)).toEqual({ page, late: false, blank: true });
  });

  it("keeps the blank page's place after an error that is not about it", async () => {
    const { store } = setup(failing(new ApiError("RATE_LIMITED", "slow down", { status: 429 })));
    store.open({ pageId: PageId.parse(uuid(8)), teamId: to.teamId, parentPageId: null, isBlank: () => true });
    await store.apply(ctx, HABIT, to);
    expect(store.getState().replaces).not.toBeNull();
    expect(store.getState().applyError).toBe("Something went wrong. Try again.");
  });

  it("offers another place when the blank page cannot be replaced any more", async () => {
    const { store } = setup(failing(new ApiError("NOT_FOUND", "gone", { status: 404 })));
    store.open({ pageId: PageId.parse(uuid(8)), teamId: to.teamId, parentPageId: null, isBlank: () => true });
    await store.apply(ctx, HABIT, to);
    expect(store.getState()).toMatchObject({ open: true, replaces: null, applyError: "That page has changed, so it stays as it is. Choose where to add the template." });
  });
});
