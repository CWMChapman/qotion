// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { useDefs } from "../toolbar/hooks.ts";
import { databaseActions, databaseStore } from "../../store.ts";
import { COLLECTION, NOTES, TAG, TITLE, CALC, USER, VIEW, WS } from "../values/test-api.ts";
import { TableHeader } from "./TableHeader.tsx";

vi.mock("../../store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../store.ts")>();
  const { fakeApi: api } = await import("../values/test-api.ts");
  const store = real.createDatabaseStore({ api, accountIndex: () => 0, newId: () => crypto.randomUUID() });
  return { ...real, databaseStore: store, databaseActions: store.actions };
});

setupDom();

const visible = () => databaseStore.getState().views[VIEW]?.config.visible;

function Header() {
  const cols = useDefs(COLLECTION);
  return <TableHeader cols={cols} viewId={VIEW} widthOf={() => 120} totalWidth={480} onResize={() => undefined} />;
}

const cell = (name: string): HTMLElement => {
  const el = screen.getByText(name).closest<HTMLElement>("[role=button]");
  if (el === null) throw new Error(`no header for ${name}`);
  return el;
};

beforeEach(async () => {
  databaseActions.bind(null);
  databaseActions.bind({ userId: USER, workspaceId: WS });
  await databaseActions.loadCollection(COLLECTION);
});

describe("TableHeader keyboard move", () => {
  it("Alt+Right moves the focused column one place right", () => {
    render(<Header />);
    fireEvent.keyDown(cell("Notes"), { key: "ArrowRight", altKey: true });
    expect(visible()).toEqual([TITLE, TAG, NOTES, CALC]);
  });

  it("Alt+Left moves it left, and stops at the first and last place", () => {
    render(<Header />);
    fireEvent.keyDown(cell("Calc"), { key: "ArrowLeft", altKey: true });
    expect(visible()).toEqual([TITLE, NOTES, CALC, TAG]);
    fireEvent.keyDown(cell("Name"), { key: "ArrowLeft", altKey: true });
    fireEvent.keyDown(cell("Tag"), { key: "ArrowRight", altKey: true });
    expect(visible()).toEqual([TITLE, NOTES, CALC, TAG]);
  });

  it("Arrow keys without Alt do not move a column", () => {
    render(<Header />);
    fireEvent.keyDown(cell("Notes"), { key: "ArrowRight" });
    expect(visible()).toEqual([TITLE, NOTES, TAG, CALC]);
  });
});
