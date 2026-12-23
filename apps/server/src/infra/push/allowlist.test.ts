import { describe, expect, it } from "vitest";
import { isAllowedPushEndpoint } from "./allowlist.ts";

describe("isAllowedPushEndpoint", () => {
  it.each<[string, boolean]>([
    ["https://fcm.googleapis.com/fcm/send/abc", true],
    ["https://updates.push.services.mozilla.com/wpush/v2/abc", true],
    ["https://push.services.mozilla.com/wpush/v2/abc", true],
    ["https://web.push.apple.com/Q123", true],
    ["https://push.apple.com/Q123", true],
    ["https://wns2-bl2p.notify.windows.com/w/?token=abc", true],
    ["https://notify.windows.com/w/?token=abc", true],
    ["https://fcm.googleapis.com:443/fcm/send/abc", true],
    ["http://fcm.googleapis.com/fcm/send/abc", false],
    ["https://fcm.googleapis.com.evil.com/fcm/send/abc", false],
    ["https://127.0.0.1/x", false],
    ["https://[::1]/x", false],
    ["https://u:p@fcm.googleapis.com/fcm/send/abc", false],
    ["https://u@fcm.googleapis.com/fcm/send/abc", false],
    ["https://fcm.googleapis.com:8443/fcm/send/abc", false],
    ["not-a-url", false],
  ])("%s → %s", (url, expected) => {
    expect(isAllowedPushEndpoint(url)).toBe(expected);
  });
});
