// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { CollectionId, RowId } from "@tn/core/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { Peek } from "./Peek.tsx";

const ROW = RowId.parse("01950000-0000-7000-8000-000000000101");
const DB = CollectionId.parse("01950000-0000-7000-8000-000000000102");

const patchRow = vi.hoisted(() => vi.fn());

vi.mock("../account/index.ts", () => ({
  useAccount: () => ({ accountIndex: 0, userId: "u", workspace: { id: "w", slug: "ada" } }),
}));
vi.mock("../database/index.ts", () => {
  const state = { rows: { "01950000-0000-7000-8000-000000000101": { title: "" } }, status: {} };
  return {
    RowHeader: () => null,
    getNavList: () => [],
    databaseActions: { patchRow },
    databaseSelectors: { properties: () => [{ id: "title-prop", type: "title" }], isRowTrashed: () => false },
    useDatabase: (select: (s: typeof state) => unknown) => select(state),
  };
});
vi.mock("./PeekBody.tsx", () => ({ PeekBody: () => null }));

describe("Peek", () => {
  setupDom();
  beforeEach(() => {
    patchRow.mockClear();
  });

  it("focuses the empty title; Escape saves and leaves it, a second Escape closes the peek", () => {
    const onClose = vi.fn();
    render(<Peek rowId={ROW} collectionId={DB} viewKey="v" onClose={onClose} onStep={vi.fn()} />);
    const title = screen.getByLabelText("Row title");
    expect(document.activeElement).toBe(title);

    fireEvent.change(title, { target: { value: "Named" } });
    fireEvent.keyDown(title, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(patchRow).toHaveBeenCalledWith(ROW, { "title-prop": [{ text: "Named" }] });

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to an open menu", () => {
    const onClose = vi.fn();
    render(
      <>
        <div role="menu" />
        <Peek rowId={ROW} collectionId={DB} viewKey="v" onClose={onClose} onStep={vi.fn()} />
      </>,
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("takes focus on open and gives it back to the opener on close", () => {
    patchRow.mockClear();
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const view = render(<Peek rowId={ROW} collectionId={DB} viewKey="v" onClose={vi.fn()} onStep={vi.fn()} />);
    expect(screen.getByRole("complementary", { name: "Row peek" }).contains(document.activeElement)).toBe(true);

    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
