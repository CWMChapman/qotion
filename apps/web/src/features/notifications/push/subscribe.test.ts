import { PushSubscriptionId, UserId } from "@tn/core/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  disablePush,
  enablePush,
  isPushSubscribed,
  type PushManagerLike,
  type PushSubscriptionLike,
} from "./subscribe.ts";

const USER = UserId.parse("01950000-0000-7000-8000-000000000001");
const SUB_ID = PushSubscriptionId.parse("01950000-0000-7000-8000-000000000d01");
const CTX = { account: 0, userId: USER };
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/sub-1";
const P256DH = "B".repeat(87);
const AUTH = "a".repeat(22);

function makeSubscription(unsubscribe = vi.fn(async () => true)): PushSubscriptionLike {
  return {
    endpoint: ENDPOINT,
    toJSON: () => ({ keys: { p256dh: P256DH, auth: AUTH } }),
    unsubscribe,
  };
}

describe("push subscribe", () => {
  it("does not POST when notification permission is denied", async () => {
    const subscribePush = vi.fn();
    const getPushConfig = vi.fn();

    const result = await enablePush(CTX, {
      requestPermission: async () => "denied",
      api: {
        getPushConfig,
        subscribePush,
        unsubscribePush: vi.fn(),
      },
    });

    expect(result).toEqual({ status: "denied" });
    expect(getPushConfig).not.toHaveBeenCalled();
    expect(subscribePush).not.toHaveBeenCalled();
  });

  it("subscribes and POSTs endpoint + keys when permission is granted", async () => {
    const sub = makeSubscription();
    const subscribe = vi.fn(async () => sub);
    const pushManager: PushManagerLike = {
      getSubscription: vi.fn(async () => null),
      subscribe,
    };
    const subscribePush = vi.fn(async () => ({ id: SUB_ID }));

    const result = await enablePush(CTX, {
      requestPermission: async () => "granted",
      getRegistration: async () => ({ pushManager }),
      api: {
        getPushConfig: async () => ({
          enabled: true,
          vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
        }),
        subscribePush,
        unsubscribePush: vi.fn(),
      },
    });

    expect(result).toEqual({ status: "enabled", id: SUB_ID });
    expect(subscribe).toHaveBeenCalledWith(
      expect.objectContaining({
        userVisibleOnly: true,
        applicationServerKey: expect.any(Uint8Array),
      }),
    );
    expect(subscribePush).toHaveBeenCalledWith(CTX, {
      endpoint: ENDPOINT,
      keys: { p256dh: P256DH, auth: AUTH },
    });
  });

  it("disablePush does not unsubscribe the browser when remaining is 1", async () => {
    const unsubscribe = vi.fn(async () => true);
    const sub = makeSubscription(unsubscribe);
    const unsubscribePush = vi.fn(async () => ({ remaining: 1 }));

    const result = await disablePush(CTX, {
      getRegistration: async () => ({
        pushManager: {
          getSubscription: async () => sub,
          subscribe: vi.fn(),
        },
      }),
      api: {
        getPushConfig: vi.fn(),
        subscribePush: vi.fn(),
        unsubscribePush,
      },
    });

    expect(result).toEqual({ status: "disabled", remaining: 1 });
    expect(unsubscribePush).toHaveBeenCalledWith(CTX, { endpoint: ENDPOINT });
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it("disablePush unsubscribes the browser when remaining is 0", async () => {
    const unsubscribe = vi.fn(async () => true);
    const sub = makeSubscription(unsubscribe);
    const unsubscribePush = vi.fn(async () => ({ remaining: 0 }));

    const result = await disablePush(CTX, {
      getRegistration: async () => ({
        pushManager: {
          getSubscription: async () => sub,
          subscribe: vi.fn(),
        },
      }),
      api: {
        getPushConfig: vi.fn(),
        subscribePush: vi.fn(),
        unsubscribePush,
      },
    });

    expect(result).toEqual({ status: "disabled", remaining: 0 });
    expect(unsubscribePush).toHaveBeenCalledWith(CTX, { endpoint: ENDPOINT });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("isPushSubscribed reflects the server status per account (MED-1)", async () => {
    const sub = makeSubscription();
    const getPushStatus = vi.fn(async () => ({ subscribed: false }));
    const reg = async () => ({
      pushManager: { getSubscription: async () => sub, subscribe: vi.fn() },
    });

    expect(await isPushSubscribed(CTX, { getRegistration: reg, api: { getPushStatus } })).toBe(false);
    expect(getPushStatus).toHaveBeenCalledWith(CTX, ENDPOINT);

    getPushStatus.mockResolvedValueOnce({ subscribed: true });
    expect(await isPushSubscribed(CTX, { getRegistration: reg, api: { getPushStatus } })).toBe(true);

    const noSubReg = async () => ({
      pushManager: { getSubscription: async () => null, subscribe: vi.fn() },
    });
    getPushStatus.mockClear();
    expect(await isPushSubscribed(CTX, { getRegistration: noSubReg, api: { getPushStatus } })).toBe(false);
    expect(getPushStatus).not.toHaveBeenCalled();
  });
});
