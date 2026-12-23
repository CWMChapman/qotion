// @vitest-environment jsdom
import { DEFAULT_THEME } from "@tn/core/contracts";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupDom } from "../../test/dom.ts";
import { ThemeSync } from "./ThemeSync.tsx";

setupDom();

const mocks = vi.hoisted(() => ({ get: vi.fn(async () => Promise.reject(new Error("offline"))) }));

vi.mock("../../common/api/index.ts", async (original) => ({
  ...(await original<object>()),
  api: () => ({ client: { get: mocks.get } }),
}));

vi.mock("../../common/theme/theme.ts", async (original) => ({
  ...(await original<object>()),
  getThemeStore: () => ({ get: () => DEFAULT_THEME, set: vi.fn(), subscribe: () => () => undefined }),
}));

// The store still shows account 0 while the URL has already moved to account 1.
vi.mock("../account/index.ts", () => ({
  useAccountStore: (select: (s: unknown) => unknown) => select({ current: { index: 0, user: { userId: "user-0" } } }),
}));

describe("ThemeSync on an account switch", () => {
  it("waits until the store shows the URL's account before syncing", async () => {
    const view = render(<ThemeSync account={1} />);
    await Promise.resolve();
    expect(mocks.get).not.toHaveBeenCalled();

    view.rerender(<ThemeSync account={0} />);
    await vi.waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith(expect.any(String), expect.anything(), { account: 0, userId: "user-0" }),
    );
  });
});
