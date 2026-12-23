// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { setupDom } from "./dom.ts";

setupDom();

function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      clicks: {count}
    </button>
  );
}

describe("setupDom", () => {
  it("renders a component into jsdom and finds it by role", async () => {
    render(<Counter />);
    const button = screen.getByRole("button", { name: "clicks: 0" });
    await userEvent.click(button);
    expect(screen.getByRole("button", { name: "clicks: 1" })).toBeTruthy();
  });

  it("cleans up between tests", () => {
    expect(screen.queryByRole("button")).toBeNull();
  });
});
