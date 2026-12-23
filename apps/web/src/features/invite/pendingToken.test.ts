// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToken, isTokenInMemoryOnly, readToken, stashToken } from "./pendingToken.ts";

const STORAGE_KEY = "tn:v1:pending-invite";

describe("pendingToken", () => {
  beforeEach(() => {
    clearToken();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearToken();
    window.sessionStorage.clear();
  });

  it("stashes, reads, and clears the token in sessionStorage", () => {
    expect(readToken()).toBeNull();

    const persisted = stashToken("tok-12345678901234567890");
    expect(persisted).toBe(true);
    expect(isTokenInMemoryOnly()).toBe(false);
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBe("tok-12345678901234567890");
    expect(readToken()).toBe("tok-12345678901234567890");

    clearToken();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(readToken()).toBeNull();
  });

  it("falls back to in-memory storage when sessionStorage throws and clearToken removes it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("SecurityError");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("SecurityError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("SecurityError");
    });

    const persisted = stashToken("tok-fallback-1234567890");
    expect(persisted).toBe(false);
    expect(isTokenInMemoryOnly()).toBe(true);
    expect(readToken()).toBe("tok-fallback-1234567890");

    clearToken();
    expect(isTokenInMemoryOnly()).toBe(false);
    expect(readToken()).toBeNull();
  });
});
