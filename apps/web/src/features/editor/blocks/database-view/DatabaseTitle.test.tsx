// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CollectionId } from "@tn/core/contracts";
import { setupDom } from "../../../../test/dom.ts";
import { DatabaseTitle } from "./DatabaseTitle.tsx";

setupDom();

// The store writes are the edge: the save is held open so the test can type while it is in flight.
const save = vi.hoisted(() => ({ finish: (): void => {} }));
vi.mock("../../../sidebar/index.ts", () => ({
  sidebarActions: { rename: () => new Promise<void>((resolve) => (save.finish = resolve)) },
}));
vi.mock("../../../database/index.ts", () => ({
  databaseActions: { loadCollection: () => Promise.resolve() },
  databaseStore: { getState: () => ({}) },
  databaseSelectors: { bundle: () => ({ collection: { title: "Tasks" } }) },
}));

describe("DatabaseTitle", () => {
  it("keeps text typed while the previous title is still saving", async () => {
    render(<DatabaseTitle collectionId={"01950000-0000-7000-8000-000000000003" as CollectionId} title="" editable />);
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Database title" });
    fireEvent.change(input, { target: { value: "Tasks" } });
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: "Tasks for May" } });
    await act(async () => save.finish());
    expect(input.value).toBe("Tasks for May");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Enter moves to the first row's title cell, but not while an input method is composing", () => {
    render(
      <div className="database-view-block">
        <DatabaseTitle collectionId={"01950000-0000-7000-8000-000000000003" as CollectionId} title="Tasks" editable />
        <div className="t-row t-body">
          <div className="t-cell t-title">
            <div className="editable" tabIndex={0} data-testid="first-title" />
          </div>
        </div>
      </div>,
    );
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Database title" });
    input.focus();
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByTestId("first-title"));
  });
});
