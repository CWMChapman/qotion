import { describe, expect, it } from "vitest";
import { OFFLINE_NOT_CACHED, OFFLINE_UNSUPPORTED, OfflineError } from "../../common/offline/errors.ts";
import { isOfflineLoad, settingsErrorText } from "./offlineError.ts";

describe("settings offline errors", () => {
  it.each([OFFLINE_NOT_CACHED, OFFLINE_UNSUPPORTED] as const)("never shows %s", (code) => {
    expect(settingsErrorText(code)).not.toContain("OFFLINE_");
    expect(settingsErrorText(new OfflineError(code).message)).toMatch(/^You're offline/);
  });

  it("recognises an offline load from a stored message", () => {
    expect(isOfflineLoad(new OfflineError(OFFLINE_NOT_CACHED).message)).toBe(true);
    expect(isOfflineLoad(new OfflineError(OFFLINE_UNSUPPORTED).message)).toBe(false);
  });
});
