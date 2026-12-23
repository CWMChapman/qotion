// @vitest-environment jsdom
import { CollectionBundle, type CollectionId, type PropertyId, type UserId, View, type ViewId, type WorkspaceId } from "@tn/core/contracts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import type { DatabaseApi } from "../../api.ts";
import { databaseActions } from "../../store.ts";
import { resolveDropAnchor } from "./useViewTabDrag.ts";
import { ViewTabs } from "./ViewTabs.tsx";

const uid = (n: number): string => `01950000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const WS = uid(1) as WorkspaceId;
const USER = uid(2) as UserId;
const TEAM = uid(3);
const C = uid(10) as CollectionId;
const TITLE = uid(20) as PropertyId;
const [V1, V2, V3, V4, V5, V6] = [30, 31, 32, 33, 34, 35].map((n) => uid(n) as ViewId) as [ViewId, ViewId, ViewId, ViewId, ViewId, ViewId];
const AT = "2026-12-09T10:00:00.000Z";

const viewOf = (id: ViewId, name: string, position: string) =>
  View.parse({
    collectionId: C,
    hostPageId: null,
    config: { v: 1, id, name, type: "table", visible: [TITLE], widths: {}, sorts: [], quickFilters: [] },
    position,
    version: 1,
  });

const BUNDLE = CollectionBundle.parse({
  collection: { id: C, workspaceId: WS, teamId: TEAM, title: "Items", description: "d", isInline: false, parentPageId: null, version: 1, createdAt: AT, updatedAt: AT },
  properties: [{ collectionId: C, def: { v: 1, id: TITLE, name: "Name", type: "title", config: {} }, position: "a0", version: 1 }],
  views: [viewOf(V1, "Alpha", "a0"), viewOf(V2, "Beta", "a1"), viewOf(V3, "Gamma", "a2")],
});

vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const api = {
    fetchBundle: async () => BUNDLE,
    fetchAllRows: async () => ({ rows: [], truncated: false }),
  } as unknown as DatabaseApi;
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

setupDom();
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

function mockTabRects(container: HTMLElement) {
  const wraps = [...container.querySelectorAll<HTMLElement>(".view-tabs-strip > .view-tab-wrap")];
  wraps.forEach((el, i) => {
    el.getBoundingClientRect = () => ({ left: i * 100, right: (i + 1) * 100, width: 100, top: 0, bottom: 28, height: 28, x: i * 100, y: 0, toJSON: () => ({}) });
  });
}

function pointerDown(el: HTMLElement, clientX: number, pointerId = 1) {
  const evt = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX });
  Object.defineProperty(evt, "isPrimary", { value: true });
  Object.defineProperty(evt, "pointerType", { value: "mouse" });
  Object.defineProperty(evt, "pointerId", { value: pointerId });
  act(() => {
    el.dispatchEvent(evt);
  });
}

function windowPointer(type: string, clientX: number, opts?: { buttons?: number; pointerId?: number }) {
  const buttons = opts?.buttons ?? (type === "pointermove" ? 1 : 0);
  const evt = new MouseEvent(type, { bubbles: true, cancelable: true, buttons, clientX });
  Object.defineProperty(evt, "pointerId", { value: opts?.pointerId ?? 1 });
  act(() => {
    window.dispatchEvent(evt);
  });
}

describe("ViewTabs drag and keyboard reorder", () => {
  beforeEach(async () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 800 });
    databaseActions.bind(null);
    databaseActions.bind({ userId: USER, workspaceId: WS });
    await databaseActions.loadCollection(C, { viewId: V1 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("drags >= 4 px to moveView and suppresses onSelectView, while click < 4 px selects without moving", () => {
    const moveSpy = vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    const onSelect = vi.fn();
    const { container } = render(<ViewTabs dbRef={{ collectionId: C, viewId: V1 }} onSelectView={onSelect} />);
    mockTabRects(container);

    const alphaTab = screen.getByRole("tab", { name: "Alpha" });
    pointerDown(alphaTab, 50);
    windowPointer("pointermove", 280);
    windowPointer("pointerup", 280);
    fireEvent.click(alphaTab);

    expect(moveSpy).toHaveBeenCalledWith(V1, V3);
    expect(onSelect).not.toHaveBeenCalled();

    moveSpy.mockClear();
    const betaTab = screen.getByRole("tab", { name: "Beta" });
    pointerDown(betaTab, 150);
    windowPointer("pointermove", 152);
    windowPointer("pointerup", 152);
    fireEvent.click(betaTab);

    expect(moveSpy).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith(V2);
  });

  it("the dragged tab follows the pointer and the tabs it passes make room", () => {
    vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    const { container } = render(<ViewTabs dbRef={{ collectionId: C, viewId: V1 }} onSelectView={vi.fn()} />);
    mockTabRects(container);
    const transforms = () => [...container.querySelectorAll<HTMLElement>(".view-tab-wrap")].map((el) => el.style.transform);

    pointerDown(screen.getByRole("tab", { name: "Alpha" }), 50);
    windowPointer("pointermove", 90);
    expect(transforms()).toEqual(["translateX(40px)", "", ""]);
    windowPointer("pointermove", 110);
    expect(transforms()).toEqual(["translateX(60px)", "translateX(-100px)", ""]);
    windowPointer("pointermove", 900);
    expect(transforms()).toEqual(["translateX(200px)", "translateX(-100px)", "translateX(-100px)"]);
    windowPointer("pointermove", 60);
    expect(transforms()).toEqual(["translateX(10px)", "", ""]);
    windowPointer("pointerup", 60);
    expect(transforms()).toEqual(["", "", ""]);
  });

  it("pointercancel clears drop state without moving and subsequent click still selects", async () => {
    const moveSpy = vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    const onSelect = vi.fn();
    const { container } = render(<ViewTabs dbRef={{ collectionId: C, viewId: V1 }} onSelectView={onSelect} />);
    mockTabRects(container);

    const alphaTab = screen.getByRole("tab", { name: "Alpha" });
    pointerDown(alphaTab, 50);
    windowPointer("pointermove", 280);
    expect(container.querySelector(".view-tab-wrap.dragging")).not.toBeNull();
    windowPointer("pointercancel", 280);
    expect([...container.querySelectorAll<HTMLElement>(".view-tab-wrap")].every((el) => el.style.transform === "")).toBe(true);
    expect(container.querySelector(".view-tab-wrap.dragging")).toBeNull();
    expect(moveSpy).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    fireEvent.click(screen.getByRole("tab", { name: "Beta" }));
    expect(onSelect).toHaveBeenCalledWith(V2);
  });

  it("Alt+ArrowRight and Alt+ArrowLeft on a focused tab call moveView and retain focus", () => {
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    const moveSpy = vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    render(<ViewTabs dbRef={{ collectionId: C, viewId: V2 }} onSelectView={vi.fn()} />);

    const betaTab = screen.getByRole("tab", { name: "Beta" });
    betaTab.focus();
    fireEvent.keyDown(betaTab, { key: "ArrowRight", altKey: true });
    expect(moveSpy).toHaveBeenCalledWith(V2, V3);
    expect(document.activeElement).toBe(betaTab);

    moveSpy.mockClear();
    fireEvent.keyDown(betaTab, { key: "ArrowLeft", altKey: true });
    expect(moveSpy).toHaveBeenCalledWith(V2, null);
    expect(document.activeElement).toBe(betaTab);
    raf.mockRestore();
  });

  it("clicking View actions and context-menu Rename still work after drag support is added", () => {
    const moveSpy = vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    render(<ViewTabs dbRef={{ collectionId: C, viewId: V1 }} onSelectView={vi.fn()} />);

    const moreBtn = screen.getByRole("button", { name: "View actions" });
    fireEvent.pointerDown(moreBtn, { isPrimary: true, button: 0, pointerType: "mouse", clientX: 90 });
    fireEvent.click(moreBtn);
    expect(moveSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDefined();

    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(screen.getByRole("textbox", { name: "Rename view" })).toBeDefined();
  });

  it("cancels drag on window blur, when primary button is released, and ignores other pointerIds (Finding 4)", () => {
    const moveSpy = vi.spyOn(databaseActions, "moveView").mockResolvedValue(undefined);
    const { container } = render(<ViewTabs dbRef={{ collectionId: C, viewId: V1 }} onSelectView={vi.fn()} />);
    mockTabRects(container);

    const alphaTab = screen.getByRole("tab", { name: "Alpha" });

    // 1. Other pointerId is ignored.
    pointerDown(alphaTab, 50, 1);
    windowPointer("pointermove", 280, { buttons: 1, pointerId: 2 });
    expect(container.querySelector(".view-tab-wrap.dragging")).toBeNull();
    windowPointer("pointerup", 280, { pointerId: 2 });
    expect(moveSpy).not.toHaveBeenCalled();

    // 2. Window blur cancels active drag.
    windowPointer("pointermove", 280, { buttons: 1, pointerId: 1 });
    expect(container.querySelector(".view-tab-wrap.dragging")).not.toBeNull();
    act(() => {
      window.dispatchEvent(new FocusEvent("blur"));
    });
    expect(container.querySelector(".view-tab-wrap.dragging")).toBeNull();
    expect(moveSpy).not.toHaveBeenCalled();

    // 3. pointermove with primary button no longer held (buttons: 0) cancels drag.
    pointerDown(alphaTab, 50, 1);
    windowPointer("pointermove", 280, { buttons: 1, pointerId: 1 });
    expect(container.querySelector(".view-tab-wrap.dragging")).not.toBeNull();
    windowPointer("pointermove", 280, { buttons: 0, pointerId: 1 });
    expect(container.querySelector(".view-tab-wrap.dragging")).toBeNull();
    windowPointer("pointerup", 280, { pointerId: 1 });
    expect(moveSpy).not.toHaveBeenCalled();
  });
});

describe("resolveDropAnchor with a pinned active tab", () => {
  const [A, B, G, D, E, K] = [
    viewOf(V1, "Alpha", "a0"),
    viewOf(V2, "Beta", "a1"),
    viewOf(V3, "Gamma", "a2"),
    viewOf(V4, "Delta", "a3"),
    viewOf(V5, "Epsilon", "a4"),
    viewOf(V6, "Kappa", "a5"),
  ];

  it("clamps non-pinned tabs to drop before the pinned active tab while allowing the pinned tab to move left", () => {
    const views = [A, B, G, D, E, K];
    const shown = [A, B, G, K];
    expect(resolveDropAnchor(views, shown, { id: V3, at: 4 })).toBeUndefined();
    expect(resolveDropAnchor(views, shown, { id: V2, at: 4 })).toBe(V3);
    expect(resolveDropAnchor(views, shown, { id: V6, at: 1 })).toBe(V1);
    expect(resolveDropAnchor(views, shown, { id: V6, at: 4 })).toBeUndefined();
  });

  it("allows dropping at the end when shown tabs are contiguous", () => {
    const views = [A, B, G, D];
    const shown = [A, B, G];
    expect(resolveDropAnchor(views, shown, { id: V1, at: 3 })).toBe(V3);
  });
});
