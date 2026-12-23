// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpGate } from "./McpGate.tsx";

const state = vi.hoisted(() => ({ meta: null as { capabilities: { mcp?: boolean } } | null }));
const loadMeta = vi.hoisted(() => vi.fn());

vi.mock("../account/store.ts", async (importOriginal) => ({ ...(await importOriginal<object>()), accountActions: { loadMeta } }));
vi.mock("../account/useStore.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAccountStore: (select: (s: typeof state) => unknown) => select(state),
}));

afterEach(() => {
  cleanup();
  state.meta = null;
  vi.resetAllMocks();
});

const gate = () => render(<McpGate feature="API tokens">content</McpGate>);

describe("McpGate", () => {
  it("explains HTTPS instead of the section when the server has no MCP", () => {
    state.meta = { capabilities: { mcp: false } };
    gate();
    expect(screen.getByText(/API tokens need a secure address/)).toBeTruthy();
    expect(screen.queryByText("content")).toBeNull();
  });

  it("renders the section when MCP is served", () => {
    state.meta = { capabilities: { mcp: true } };
    gate();
    expect(screen.getByText("content")).toBeTruthy();
  });

  it("asks for the capability when it is not loaded, and shows the section if that fails", async () => {
    loadMeta.mockRejectedValue(new Error("offline"));
    gate();
    expect(screen.queryByText("content")).toBeNull();
    expect(await screen.findByText("content")).toBeTruthy();
    expect(loadMeta).toHaveBeenCalled();
  });
});
