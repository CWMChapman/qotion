import { describe, expect, it } from "vitest";
import { OFFLINE_MESSAGES, OFFLINE_NOT_CACHED, OFFLINE_UNSUPPORTED, OfflineError, isNotCachedText } from "./errors.ts";

describe("OfflineError wording", () => {
  it.each([OFFLINE_NOT_CACHED, OFFLINE_UNSUPPORTED] as const)("prints a sentence, never %s", (code) => {
    const error = new OfflineError(code);
    expect(error.code).toBe(code);
    expect(error.message).toBe(OFFLINE_MESSAGES[code]);
    expect(error.message).toMatch(/^You're offline/);
    expect(error.message).not.toContain("OFFLINE_");
  });

  it("is still recognised as not cached from a code or a stored message", () => {
    expect(isNotCachedText(OFFLINE_NOT_CACHED)).toBe(true);
    expect(isNotCachedText(new OfflineError(OFFLINE_NOT_CACHED).message)).toBe(true);
    expect(isNotCachedText(new OfflineError(OFFLINE_UNSUPPORTED).message)).toBe(false);
    expect(isNotCachedText(null)).toBe(false);
  });
});
