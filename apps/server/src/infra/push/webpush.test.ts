import { NotificationId, UserId, type PushMessage } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { WebPushError } from "web-push";
import { createWebPush } from "./webpush.ts";

const USER_ID = UserId.parse("01950000-0000-7000-8000-000000000001");
const NOTIFICATION_ID = NotificationId.parse("01950000-0000-7000-8000-000000000c01");

const SAMPLE_MESSAGE: PushMessage = {
  v: 1,
  title: "Acme: Ada mentioned you",
  body: "Check this out",
  url: `/n/${NOTIFICATION_ID}?u=${USER_ID}`,
  tag: NOTIFICATION_ID,
  notificationId: NOTIFICATION_ID,
};

const KEYS = { p256dh: "p256dh-secret-key", auth: "auth-secret-val" };

describe("createWebPush", () => {
  it("refuses non-allowlisted endpoints without calling the vendor", async () => {
    const sendNotification = vi.fn();
    const warn = vi.fn();
    const push = createWebPush({
      publicKey: "pub",
      privateKey: "priv",
      subject: "mailto:admin@example.com",
      sendNotification,
      log: { warn },
    });

    const result = await push.send(
      { userId: USER_ID, endpoint: "https://127.0.0.1/push/secret-path", keys: KEYS },
      SAMPLE_MESSAGE,
    );

    expect(result).toEqual({ ok: false, gone: true, status: null });
    expect(sendNotification).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("127.0.0.1");
    expect(logged).not.toContain("secret-path");
    expect(logged).not.toContain(KEYS.p256dh);
    expect(logged).not.toContain(KEYS.auth);
  });

  it("sends to allowlisted endpoints with TTL 86400, timeout 10000, and VAPID details", async () => {
    const sendNotification = vi.fn().mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    const push = createWebPush({
      publicKey: "pub-key",
      privateKey: "priv-key",
      subject: "mailto:admin@example.com",
      sendNotification,
    });

    const endpoint = "https://fcm.googleapis.com/fcm/send/sub-token";
    const result = await push.send({ userId: USER_ID, endpoint, keys: KEYS }, SAMPLE_MESSAGE);

    expect(result).toEqual({ ok: true, gone: false, status: 201 });
    expect(sendNotification).toHaveBeenCalledWith(
      { endpoint, keys: KEYS },
      JSON.stringify(SAMPLE_MESSAGE),
      {
        TTL: 86_400,
        timeout: 10_000,
        vapidDetails: {
          subject: "mailto:admin@example.com",
          publicKey: "pub-key",
          privateKey: "priv-key",
        },
      },
    );
  });

  it("maps 404 and 410 responses to gone: true and logs only the endpoint host", async () => {
    const endpoint = "https://updates.push.services.mozilla.com/wpush/v2/secret-sub-token";
    const sendNotification = vi
      .fn()
      .mockRejectedValueOnce(new WebPushError("Gone", 410, {}, "", endpoint))
      .mockRejectedValueOnce(new WebPushError("Not Found", 404, {}, "", endpoint))
      .mockRejectedValueOnce(new WebPushError("Server Error", 500, {}, "", endpoint));
    const warn = vi.fn();
    const push = createWebPush({
      publicKey: "pub",
      privateKey: "priv",
      subject: "https://app.example.com",
      sendNotification,
      log: { warn },
    });

    expect(await push.send({ userId: USER_ID, endpoint, keys: KEYS }, SAMPLE_MESSAGE)).toEqual({
      ok: false,
      gone: true,
      status: 410,
    });
    expect(await push.send({ userId: USER_ID, endpoint, keys: KEYS }, SAMPLE_MESSAGE)).toEqual({
      ok: false,
      gone: true,
      status: 404,
    });
    expect(await push.send({ userId: USER_ID, endpoint, keys: KEYS }, SAMPLE_MESSAGE)).toEqual({
      ok: false,
      gone: false,
      status: 500,
    });

    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("updates.push.services.mozilla.com");
    expect(logged).not.toContain("secret-sub-token");
    expect(logged).not.toContain(KEYS.p256dh);
    expect(logged).not.toContain(KEYS.auth);
  });
});
