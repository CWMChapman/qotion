// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { PageDetail } from "@tn/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../test/dom.ts";
import { BlankPageStart, canStartFromTemplate } from "./BlankPageStart.tsx";

const id = "01950000-0000-7000-8000-000000000101";
const world = vi.hoisted(() => ({ pages: {} as Record<string, object>, page: { detail: null as object | null, draftTitle: null as string | null }, opened: [] as { isBlank: () => boolean }[] }));

vi.mock("../../sidebar/index.ts", () => ({ sidebarStore: { getState: () => ({ pages: world.pages }) } }));
vi.mock("../../templates/index.ts", () => ({ openTemplates: (replaces: { isBlank: () => boolean }) => world.opened.push(replaces) }));
vi.mock("../store.ts", () => ({ pageStore: { getState: () => world.page } }));

const detail = (page: object = {}, rest: object = {}) =>
  ({ page: { id, teamId: "t", parentPageId: null, parentType: "team", icon: null, cover: null, trashedAt: null, ...page }, breadcrumbs: [], canEdit: true, isDatabase: false, hasChildren: false, ...rest }) as unknown as PageDetail;

setupDom();
afterEach(() => {
  world.pages = {};
  world.opened = [];
});

describe("canStartFromTemplate", () => {
  it("is for a page with nothing in it", () => {
    expect(canStartFromTemplate(detail(), "")).toBe(true);
    expect(canStartFromTemplate(detail({ parentType: "page", parentPageId: "p" }), "")).toBe(true);
  });

  it.each<[string, PageDetail]>([
    ["a row", detail({ parentType: "collection" })],
    ["a database", detail({}, { isDatabase: true })],
    ["a row template", detail({ isTemplate: true })],
    ["a page with subpages the sidebar does not list", detail({}, { hasChildren: true })],
    ["a page the server says nothing about", detail({}, { hasChildren: undefined })],
    ["a read-only page", detail({}, { canEdit: false })],
    ["a trashed page", detail({ trashedAt: "2026-01-01T00:00:00.000Z" })],
    ["a page with an icon", detail({ icon: "🌵" })],
    ["a page with a cover", detail({ cover: { v: 1, kind: "gallery", id: "ocean" } })],
  ])("is not for %s", (_name, page) => {
    expect(canStartFromTemplate(page, "")).toBe(false);
  });

  it("is not for a page with a title or subpages", () => {
    expect(canStartFromTemplate(detail(), "Plans")).toBe(false);
    world.pages = { child: { id: "child", parentPageId: id } };
    expect(canStartFromTemplate(detail(), "")).toBe(false);
  });
});

it("hands the gallery a check that reads the page as it is then", () => {
  let body = true;
  world.page = { detail: detail(), draftTitle: "" };
  render(<BlankPageStart detail={detail()} bodyIsBlank={() => body} />);
  fireEvent.click(screen.getByRole("button", { name: "Start from a template" }));
  const isBlank = () => world.opened[0]?.isBlank();
  expect(isBlank()).toBe(true);
  body = false;
  expect(isBlank()).toBe(false);
  body = true;
  world.page = { detail: detail(), draftTitle: "Typed" };
  expect(isBlank()).toBe(false);
  world.page = { detail: detail({ id: "other" }), draftTitle: "" };
  expect(isBlank()).toBe(false);
});
