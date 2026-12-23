// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { backToPeek, openRow, peekReturnMode, readPeekMode, setPeekMode } from "./peekMode.ts";

const url = (): string => `${window.location.pathname}${window.location.search}`;

describe("peek mode", () => {
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("is side by default, remembered per view, and survives a broken stored value", () => {
    expect(readPeekMode("a")).toBe("side");
    setPeekMode("a", "center");
    setPeekMode("b", "full");
    expect([readPeekMode("a"), readPeekMode("b"), readPeekMode("c")]).toEqual(["center", "full", "side"]);
    window.localStorage.setItem("tn:v1:peek-mode", "{nope");
    expect(readPeekMode("a")).toBe("side");
  });

  it("opens a row as a peek, or as its page for a full-page view, and Back returns to where it was", () => {
    window.history.replaceState(null, "", "/db?v=1");
    openRow({ rowId: "r1", fullPath: "/p/r1", viewKey: "a" });
    expect(url()).toBe("/db?v=1&peek=r1");

    window.history.replaceState(null, "", "/db?v=1");
    setPeekMode("a", "full");
    openRow({ rowId: "r1", fullPath: "/p/r1", viewKey: "a" });
    expect(url()).toBe("/p/r1");

    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    backToPeek("r1", "/fallback");
    expect(back).toHaveBeenCalledOnce();
    // Asking for the peek once does not change how the view opens rows.
    expect(readPeekMode("a")).toBe("full");
  });

  it("names the peek that Back to peek returns to", () => {
    window.history.replaceState(null, "", "/db");
    expect(peekReturnMode("r1")).toBeNull();
    setPeekMode("a", "full");
    openRow({ rowId: "r1", fullPath: "/p/r1", viewKey: "a" });
    expect(peekReturnMode("r1")).toBe("side");
    setPeekMode("a", "center");
    expect(peekReturnMode("r1")).toBe("center");
    expect(peekReturnMode("r2")).toBeNull();
  });

  it("navigates to the remembered URL once another entry is on top, and to the fallback for an unknown row", () => {
    window.history.replaceState(null, "", "/db");
    setPeekMode("a", "full");
    openRow({ rowId: "r1", fullPath: "/p/r1", viewKey: "a" });
    window.history.pushState({ key: "other" }, "", "/p/r1");
    backToPeek("r1", "/fallback");
    expect(url()).toBe("/db?peek=r1");
    backToPeek("r2", "/fallback?peek=r2");
    expect(url()).toBe("/fallback?peek=r2");
  });

  it("tells the host page which view of an inline database a peek came from", () => {
    window.history.replaceState(null, "", "/page");
    openRow({ rowId: "r1", fullPath: "/p/r1", viewKey: "view1", peekDb: "db1" });
    expect(url()).toBe("/page?peek=r1&peekDb=db1&peekView=view1");
  });
});
