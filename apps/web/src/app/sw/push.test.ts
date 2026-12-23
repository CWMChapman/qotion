import { describe, expect, it, vi } from "vitest";
import {
  handleNotificationClick,
  handlePush,
  registerPushHandlers,
  type SwClient,
  type SwNotificationEvent,
  type SwNotificationOptions,
  type SwPushEvent,
  type SwScope,
} from "./push.ts";

const ORIGIN = "https://qotion.example";
const VALID_NOTIFICATION_ID = "01950000-0000-7000-8000-000000000c01";

function createFakeSw(existingClients: readonly SwClient[] = []): {
  sw: SwScope;
  showNotification: ReturnType<typeof vi.fn<(title: string, options?: SwNotificationOptions) => Promise<void>>>;
  openWindow: ReturnType<typeof vi.fn<(url: string) => Promise<SwClient | null>>>;
  getPushListener: () => ((event: SwPushEvent) => void) | undefined;
  getClickListener: () => ((event: SwNotificationEvent) => void) | undefined;
} {
  const showNotification = vi.fn(async () => {});
  const openWindow = vi.fn(async (): Promise<SwClient | null> => null);
  let pushListener: ((event: SwPushEvent) => void) | undefined;
  let clickListener: ((event: SwNotificationEvent) => void) | undefined;
  const addEventListener: SwScope["addEventListener"] = (
    type: "push" | "notificationclick",
    listener: ((event: SwPushEvent) => void) | ((event: SwNotificationEvent) => void),
  ) => {
    if (type === "push") {
      pushListener = listener as (event: SwPushEvent) => void;
    } else {
      clickListener = listener as (event: SwNotificationEvent) => void;
    }
  };
  const sw: SwScope = {
    location: { origin: ORIGIN },
    registration: { showNotification },
    clients: {
      matchAll: vi.fn(async () => existingClients),
      openWindow,
    },
    addEventListener,
  };
  return {
    sw,
    showNotification,
    openWindow,
    getPushListener: () => pushListener,
    getClickListener: () => clickListener,
  };
}

describe("handlePush", () => {
  it("shows parsed PushMessage v1 notification", async () => {
    const { sw, showNotification } = createFakeSw();
    const payload = {
      v: 1,
      title: "Acme: Ada mentioned you",
      body: "Can you take a look?",
      url: `/n/${VALID_NOTIFICATION_ID}?u=01950000-0000-7000-8000-000000000001`,
      tag: VALID_NOTIFICATION_ID,
      notificationId: VALID_NOTIFICATION_ID,
    };
    const event: SwPushEvent = {
      data: { json: () => payload },
      waitUntil: vi.fn(),
    };

    await handlePush(event, sw);

    expect(showNotification).toHaveBeenCalledWith(payload.title, {
      body: payload.body,
      tag: payload.tag,
      data: { url: payload.url },
    });
  });

  it.each([
    { name: "null data", data: null },
    {
      name: "malformed JSON",
      data: {
        json: () => {
          throw new SyntaxError("Unexpected token");
        },
      },
    },
    { name: "invalid PushMessage shape", data: { json: () => ({ v: 1, title: "Hi" }) } },
    {
      name: "unsafe url in PushMessage",
      data: {
        json: () => ({
          v: 1,
          title: "Evil",
          body: "bad",
          url: "https://evil.com",
          tag: VALID_NOTIFICATION_ID,
          notificationId: VALID_NOTIFICATION_ID,
        }),
      },
    },
  ])("shows generic notification on $name", async ({ data }) => {
    const { sw, showNotification } = createFakeSw();
    const event: SwPushEvent = { data, waitUntil: vi.fn() };

    await handlePush(event, sw);

    expect(showNotification).toHaveBeenCalledWith("New notification", {
      body: "",
      tag: "tn-notification",
      data: { url: "/" },
    });
  });
});

describe("handleNotificationClick", () => {
  it.each([
    { input: "//evil.com/x", expected: `${ORIGIN}/` },
    { input: "/\\evil.com", expected: `${ORIGIN}/` },
    { input: "/\\t/evil.com", expected: `${ORIGIN}/` },
    { input: "/\t/evil.com", expected: `${ORIGIN}/` },
    { input: "https://evil.com", expected: `${ORIGIN}/` },
    { input: undefined, expected: `${ORIGIN}/` },
    { input: "/n/abc?u=1", expected: `${ORIGIN}/n/abc?u=1` },
  ])("opens $expected for notification url $input", async ({ input, expected }) => {
    const { sw, openWindow } = createFakeSw();
    const close = vi.fn();
    const event: SwNotificationEvent = {
      notification: {
        data: input === undefined ? null : { url: input },
        close,
      },
      waitUntil: vi.fn(),
    };

    await handleNotificationClick(event, sw);

    expect(close).toHaveBeenCalledOnce();
    expect(openWindow).toHaveBeenCalledWith(expected);
  });

  it("navigates and focuses an existing window client when present", async () => {
    const navigate = vi.fn(async (): Promise<SwClient | null> => null);
    const focus = vi.fn(async (): Promise<SwClient> => client);
    const client: SwClient = { url: `${ORIGIN}/`, navigate, focus };
    const { sw, openWindow } = createFakeSw([client]);
    const event: SwNotificationEvent = {
      notification: { data: { url: "/n/abc?u=1" }, close: vi.fn() },
      waitUntil: vi.fn(),
    };

    await handleNotificationClick(event, sw);

    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/n/abc?u=1`);
    expect(focus).toHaveBeenCalledOnce();
    expect(openWindow).not.toHaveBeenCalled();
  });
});

describe("registerPushHandlers", () => {
  it("registers push and notificationclick listeners that call waitUntil", async () => {
    const { sw, getPushListener, getClickListener, showNotification, openWindow } = createFakeSw();
    registerPushHandlers(sw);

    const pushListener = getPushListener();
    const clickListener = getClickListener();
    expect(pushListener).toBeTypeOf("function");
    expect(clickListener).toBeTypeOf("function");

    let pushPromise: Promise<unknown> | undefined;
    pushListener?.({
      data: null,
      waitUntil: (p: Promise<unknown>) => {
        pushPromise = p;
      },
    });
    await pushPromise;
    expect(showNotification).toHaveBeenCalledOnce();

    let clickPromise: Promise<unknown> | undefined;
    clickListener?.({
      notification: { data: { url: "/n/abc?u=1" }, close: vi.fn() },
      waitUntil: (p: Promise<unknown>) => {
        clickPromise = p;
      },
    });
    await clickPromise;
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/n/abc?u=1`);
  });
});
