import { describe, expect, it, vi } from "vitest";
import type { CollectionId, ListTemplatesResponse, PageId } from "@tn/core/contracts";
import { resolveDefaultTemplate } from "./templates.ts";
import { createDatabaseStore } from "./store.ts";
import type { DatabaseApi } from "./api.ts";
import type { TemplatesApi } from "./templatesApi.ts";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const DB = uid(1) as CollectionId;
const BUG = uid(2) as PageId;
const TASK = uid(3) as PageId;
const GONE = uid(9) as PageId;
const summary = (id: PageId, position: string) => ({ id, title: id === BUG ? "Bug" : "Task", icon: null, position });
const list = (defaultTemplateId: PageId | null): ListTemplatesResponse => ({ templates: [summary(BUG, "a0"), summary(TASK, "a1")], defaultTemplateId });

describe("resolveDefaultTemplate", () => {
  it("takes the view's choice, then the database's, then Empty", () => {
    expect(resolveDefaultTemplate(TASK, list(BUG))).toBe(TASK);
    expect(resolveDefaultTemplate(undefined, list(BUG))).toBe(BUG);
    expect(resolveDefaultTemplate(null, list(BUG))).toBeUndefined();
    expect(resolveDefaultTemplate(GONE, list(BUG))).toBe(BUG);
    expect(resolveDefaultTemplate(undefined, list(null))).toBeUndefined();
  });
});

const SCOPE = { userId: uid(20) as never, workspaceId: uid(21) as never };

function setup(templates: Partial<TemplatesApi>) {
  const api = { templates: { list: () => Promise.resolve(list(BUG)), ...templates } } as unknown as DatabaseApi;
  let n = 0;
  const store = createDatabaseStore({ api, accountIndex: () => 0, newId: () => `cmid-${++n}` });
  store.actions.bind(SCOPE);
  return store;
}
const ids = (store: ReturnType<typeof setup>) => store.getState().templates[DB]?.templates.map((t) => t.id);

describe("template store", () => {
  it("deletes optimistically and puts the template and default back when the server refuses", async () => {
    let refuse: (e: Error) => void = () => undefined;
    const store = setup({ remove: () => new Promise((_, reject) => (refuse = reject)) });
    await store.actions.loadTemplates(DB);
    const done = store.actions.deleteTemplate(DB, BUG);
    expect(ids(store)).toEqual([TASK]);
    expect(store.getState().templates[DB]?.defaultTemplateId).toBeNull();
    refuse(new Error("nope"));
    await done;
    expect(ids(store)).toEqual([BUG, TASK]);
    expect(store.getState().templates[DB]?.defaultTemplateId).toBe(BUG);
    expect(store.getState().notices).toHaveLength(1);
  });

  it("applies a default for all views at once and treats its own echo as nothing new", async () => {
    let answer: (l: ListTemplatesResponse) => void = () => undefined;
    const setDefault = vi.fn(() => new Promise<ListTemplatesResponse>((resolve) => (answer = resolve)));
    const store = setup({ setDefault });
    await store.actions.loadTemplates(DB);
    const done = store.actions.setDefaultTemplate({ collectionId: DB, viewId: uid(30) as never }, TASK, "all");
    expect(store.getState().templates[DB]?.defaultTemplateId).toBe(TASK);
    store.actions.applyEvent({ event: "collection.templates_changed", collectionId: DB, version: 2, clientMutationId: "cmid-1" } as never);
    expect(store.getState().pending).toEqual({});
    answer(list(TASK));
    await done;
    expect(store.getState().templates[DB]?.defaultTemplateId).toBe(TASK);
  });

  it("adds a created template and forgets everything when the account changes", async () => {
    const made = summary(uid(4) as PageId, "a2");
    const store = setup({ create: () => Promise.resolve(made) });
    await store.actions.loadTemplates(DB);
    await expect(store.actions.createTemplate(DB)).resolves.toBe(made.id);
    expect(ids(store)).toEqual([BUG, TASK, made.id]);
    store.actions.bind(null);
    expect(store.getState().templates).toEqual({});
  });
});
