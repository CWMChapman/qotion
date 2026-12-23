// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { LinkSheet } from "./LinkSheet.tsx";

setupDom();

const ROWS = ["Open link", "Copy link", "Edit link", "Remove link"];

describe("LinkSheet", () => {
  it.each([
    [true, ROWS],
    [false, ROWS.slice(0, 2)],
  ])("editable=%s offers %j", (editable, rows) => {
    const anchor = document.createElement("a");
    anchor.href = "https://example.org/";
    render(<LinkSheet anchor={anchor} editable={editable} onChange={() => undefined} onClose={() => undefined} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent).filter((t) => ROWS.includes(t ?? ""))).toEqual(rows);
  });
});
