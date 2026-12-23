// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CalloutView } from "./CalloutBlock.tsx";

beforeAll(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(cleanup);

const view = (icon: string, editable: boolean, onIcon = vi.fn()) => (
  <CalloutView icon={icon} background="gray" textColor="default" editable={editable} onIcon={onIcon} contentRef={() => undefined} />
);

describe("CalloutView", () => {
  it("picks and removes the icon through the emoji picker", () => {
    const onIcon = vi.fn();
    render(view("💡", true, onIcon));

    fireEvent.click(screen.getByRole("button", { name: "Change callout icon 💡" }));
    fireEvent.click(screen.getByRole("button", { name: "Icon 😀" }));
    expect(onIcon).toHaveBeenLastCalledWith("😀");

    fireEvent.click(screen.getByRole("button", { name: "Change callout icon 💡" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onIcon).toHaveBeenLastCalledWith("");
  });

  it("does not open for a reader, and shows a reader nothing for a removed icon", () => {
    render(view("💡", false));
    expect(screen.getByRole("button", { name: "Change callout icon 💡" })).toHaveProperty("disabled", true);
    cleanup();
    render(view("", false));
    expect(screen.queryByRole("button")).toBeNull();
  });
});
