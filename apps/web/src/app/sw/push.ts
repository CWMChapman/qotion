import { PushMessage, isSameOriginPath } from "@tn/core/contracts";

export interface SwNotificationOptions {
  readonly body?: string;
  readonly tag?: string;
  readonly data?: { readonly url: string };
}

export interface SwClient {
  readonly url: string;
  focus(): Promise<SwClient>;
  navigate?(url: string): Promise<SwClient | null>;
}

export interface SwClients {
  matchAll(options?: {
    readonly type?: "window" | "all";
    readonly includeUncontrolled?: boolean;
  }): Promise<readonly SwClient[]>;
  openWindow(url: string): Promise<SwClient | null>;
}

export interface SwRegistration {
  showNotification(title: string, options?: SwNotificationOptions): Promise<void>;
}

export interface SwScope {
  readonly location: { readonly origin: string };
  readonly registration: SwRegistration;
  readonly clients: SwClients;
  addEventListener(type: "push", listener: (event: SwPushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (event: SwNotificationEvent) => void): void;
}

export interface SwPushMessageData {
  json(): unknown;
}

export interface SwPushEvent {
  readonly data: SwPushMessageData | null;
  waitUntil(promise: Promise<unknown>): void;
}

export interface SwNotification {
  readonly data: unknown;
  close(): void;
}

export interface SwNotificationEvent {
  readonly notification: SwNotification;
  waitUntil(promise: Promise<unknown>): void;
}

interface ParsedNotification {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly url: string;
}

const GENERIC_NOTIFICATION: ParsedNotification = {
  title: "New notification",
  body: "",
  tag: "tn-notification",
  url: "/",
};

function parsePushPayload(data: SwPushMessageData | null): ParsedNotification {
  if (!data) return GENERIC_NOTIFICATION;
  let raw: unknown;
  try {
    raw = data.json();
  } catch {
    return GENERIC_NOTIFICATION;
  }
  const parsed = PushMessage.safeParse(raw);
  if (!parsed.success) return GENERIC_NOTIFICATION;
  return {
    title: parsed.data.title,
    body: parsed.data.body,
    tag: parsed.data.tag,
    url: parsed.data.url,
  };
}

/** Validates a notification click target URL against same-origin relative path rules, falling back to `/`. */
export function resolveSafeNotificationUrl(data: unknown, origin: string): string {
  if (typeof data !== "object" || data === null || !("url" in data)) return "/";
  const rawUrl = data.url;
  if (typeof rawUrl !== "string" || !isSameOriginPath(rawUrl)) return "/";
  try {
    const resolved = new URL(rawUrl, origin);
    if (resolved.origin !== origin) return "/";
    return rawUrl;
  } catch {
    return "/";
  }
}

/** Displays a notification for an incoming Web Push event, falling back to a generic prompt on invalid payloads. */
export async function handlePush(event: SwPushEvent, sw: SwScope): Promise<void> {
  const msg = parsePushPayload(event.data);
  await sw.registration.showNotification(msg.title, {
    body: msg.body,
    tag: msg.tag,
    data: { url: msg.url },
  });
}

/** Focuses an existing window or opens a new one at the validated same-origin notification URL. */
export async function handleNotificationClick(event: SwNotificationEvent, sw: SwScope): Promise<void> {
  event.notification.close();
  const safePath = resolveSafeNotificationUrl(event.notification.data, sw.location.origin);
  const targetUrl = new URL(safePath, sw.location.origin).href;
  const existing = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
  const client = existing[0];
  if (client) {
    if (client.navigate) await client.navigate(targetUrl);
    await client.focus();
    return;
  }
  await sw.clients.openWindow(targetUrl);
}

/** Registers `push` and `notificationclick` listeners on the service worker global scope. */
export function registerPushHandlers(sw: SwScope): void {
  sw.addEventListener("push", (event) => {
    event.waitUntil(handlePush(event, sw));
  });
  sw.addEventListener("notificationclick", (event) => {
    event.waitUntil(handleNotificationClick(event, sw));
  });
}
