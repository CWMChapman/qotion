// @vitest-environment jsdom
import { type RowId } from "@tn/core/contracts";
import { type QueryRow, schemaOf } from "@tn/core/domain";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../../../test/dom.ts";
import { NoDate } from "./NoDate.tsx";

setupDom();

const row: QueryRow = { id: "01950000-0000-7000-8000-000000000001" as RowId, createdTime: "2026-12-09T10:00:00.000Z", props: {} };

describe("the No date list", () => {
  it.each<[string, QueryRow[], number]>([
    ["with no pages", [], 0],
    ["with a page", [row], 1],
  ])("%s says how to add a date only when there is one to drag", (_name, rows, hints) => {
    render(<NoDate rows={rows} schema={schemaOf([])} propertyName="Due" onDrag={vi.fn()} onOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /No date/ }));
    expect(screen.getByText("Pages without a Due")).toBeTruthy();
    expect(screen.queryAllByText("Drag to the calendar to add a date")).toHaveLength(hints);
  });
});
