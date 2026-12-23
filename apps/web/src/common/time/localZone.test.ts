import { afterEach, expect, it, vi } from "vitest";
import { resolveLocalZone } from "./localZone.ts";

afterEach(() => vi.restoreAllMocks());

it.each([
  ["Asia/Tokyo", "Asia/Tokyo"],
  ["+05:30", "UTC"],
  ["Etc/Unknown", "UTC"],
])("%s is sent as %s", (reported, sent) => {
  const options = Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...options, timeZone: reported });
  expect(resolveLocalZone()).toBe(sent);
});
