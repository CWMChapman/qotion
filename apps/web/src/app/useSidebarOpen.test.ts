// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { navigate } from "../common/routing/index.ts";
import { useSidebarOpen } from "./useSidebarOpen.ts";

it("closes the mobile drawer on a path or query change", () => {
  const { result } = renderHook(() => useSidebarOpen(true, "user"));
  expect(result.current.sidebarOpen).toBe(false);
  for (const to of ["/a", "/a?peek=1"]) {
    act(() => result.current.toggleSidebar());
    expect(result.current.sidebarOpen).toBe(true);
    act(() => navigate(to));
    expect(result.current.sidebarOpen).toBe(false);
  }
});

it("leaves the desktop sidebar open on navigation", () => {
  const { result } = renderHook(() => useSidebarOpen(false, undefined));
  act(() => navigate("/b"));
  expect(result.current.sidebarOpen).toBe(true);
});
