// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emitUpdateRequired } from "../../../common/offline/pending.ts";
import { setupDom } from "../../../test/dom.ts";
import { applyUpdateAndReload, UpdateBanner } from "./UpdateBanner.tsx";

setupDom();

describe("UpdateBanner", () => {
  it("is hidden until updateRequired is emitted, then renders banner and reload button", () => {
    const onReload = vi.fn();
    const { container } = render(<UpdateBanner onReload={onReload} />);
    expect(container.firstChild).toBeNull();

    act(() => {
      emitUpdateRequired();
    });

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("A new version is available")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("posts SKIP_WAITING to waiting service worker and reloads", async () => {
    const postMessage = vi.fn();
    const reload = vi.fn();
    Object.defineProperty(window.navigator, "serviceWorker", {
      value: {
        getRegistration: vi.fn(async () => ({ waiting: { postMessage } })),
      },
      configurable: true,
    });
    Object.defineProperty(window, "location", {
      value: { ...window.location, reload },
      configurable: true,
    });

    await applyUpdateAndReload();

    expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
