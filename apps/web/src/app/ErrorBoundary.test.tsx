// @vitest-environment jsdom
import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../test/dom.ts";
import { AppShell } from "./AppShell.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";

setupDom();

function Thrower({ message }: { message: string }): ReactElement {
  throw new Error(message);
}

describe("ErrorBoundary", () => {
  it("renders a non-throwing child normally", () => {
    render(
      <ErrorBoundary>
        <div>Healthy content</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText("Healthy content")).toBeTruthy();
  });

  it("renders fallback with error message, Reload button, and Go home link when a child throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const reloadMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload: reloadMock },
    });

    const user = userEvent.setup();
    render(
      <ErrorBoundary>
        <Thrower message="Boom in render" />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeTruthy();
    const messageEl = screen.getByText("Boom in render");
    expect(messageEl).toBeTruthy();
    expect(messageEl.tagName.toLowerCase()).not.toBe("pre");

    const reloadBtn = screen.getByRole("button", { name: "Reload" });
    expect(reloadBtn).toBeTruthy();
    await user.click(reloadBtn);
    expect(reloadMock).toHaveBeenCalledTimes(1);

    const homeLink = screen.getByRole("link", { name: "Go home" });
    expect(homeLink.getAttribute("href")).toBe("/");
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it("resets when key changes on route change", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary key="/page-1">
        <Thrower message="Page 1 crashed" />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Something went wrong")).toBeTruthy();

    rerender(
      <ErrorBoundary key="/page-2">
        <div>Page 2 recovered</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText("Page 2 recovered")).toBeTruthy();
    errorSpy.mockRestore();
  });

  it("clears the error when resetKey changes, without remounting a healthy subtree", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary resetKey="/page-1">
        <Thrower message="Page 1 crashed" />
      </ErrorBoundary>,
    );
    expect(screen.getByText("Something went wrong")).toBeTruthy();

    rerender(
      <ErrorBoundary resetKey="/page-2">
        <div>Page 2 recovered</div>
      </ErrorBoundary>,
    );
    const node = screen.getByText("Page 2 recovered");
    rerender(
      <ErrorBoundary resetKey="/page-3">
        <div>Page 2 recovered</div>
      </ErrorBoundary>,
    );
    expect(screen.getByText("Page 2 recovered")).toBe(node);
    errorSpy.mockRestore();
  });

  it("keeps sidebar and topbar usable inside AppShell when only the page crashes", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <AppShell
        sidebarOpen
        peekOpen={false}
        onCloseSidebar={() => {}}
        sidebar={<aside>Sidebar nav</aside>}
        topbar={<header>Top bar</header>}
      >
        <Thrower message="Page area crashed" />
      </AppShell>,
    );

    expect(screen.getByText("Sidebar nav")).toBeTruthy();
    expect(screen.getByText("Top bar")).toBeTruthy();
    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText("Page area crashed")).toBeTruthy();
    errorSpy.mockRestore();
  });
});
