import type { PushSubscriptionId } from "@tn/core/contracts";
import { type NotificationsApi, notificationsApi } from "../api.ts";
import type { PushContext } from "../types.ts";

export interface PushSubscriptionLike {
  endpoint: string;
  getKey?: (name: "p256dh" | "auth") => ArrayBuffer | null;
  toJSON?: () => { keys?: { p256dh?: string; auth?: string } };
  unsubscribe(): Promise<boolean>;
}

export interface PushManagerLike {
  getSubscription(): Promise<PushSubscriptionLike | null>;
  subscribe(options: { userVisibleOnly: boolean; applicationServerKey: BufferSource | string }): Promise<PushSubscriptionLike>;
}

export interface ServiceWorkerRegistrationLike {
  pushManager: PushManagerLike;
}

export interface PushSubscribeDeps {
  api?: Pick<NotificationsApi, "getPushConfig" | "subscribePush" | "unsubscribePush">;
  requestPermission?: () => Promise<NotificationPermission>;
  getRegistration?: () => Promise<ServiceWorkerRegistrationLike>;
  label?: string;
}

export type EnablePushResult =
  | { status: "enabled"; id: PushSubscriptionId }
  | { status: "denied" }
  | { status: "disabled" };

export type DisablePushResult = { status: "disabled"; remaining: number };

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function extractKeys(sub: PushSubscriptionLike): { p256dh: string; auth: string } {
  const jsonKeys = sub.toJSON?.().keys;
  if (jsonKeys?.p256dh !== undefined && jsonKeys.auth !== undefined) {
    return { p256dh: jsonKeys.p256dh, auth: jsonKeys.auth };
  }
  const p256dhBuf = sub.getKey?.("p256dh") ?? null;
  const authBuf = sub.getKey?.("auth") ?? null;
  if (p256dhBuf === null || authBuf === null) {
    throw new Error("Push subscription missing encryption keys");
  }
  return {
    p256dh: arrayBufferToBase64Url(p256dhBuf),
    auth: arrayBufferToBase64Url(authBuf),
  };
}

function defaultRequestPermission(): Promise<NotificationPermission> {
  if (typeof Notification === "undefined") return Promise.resolve("denied");
  return Notification.requestPermission();
}

function defaultGetRegistration(): Promise<ServiceWorkerRegistrationLike> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return Promise.reject(new Error("Service worker is not supported in this browser"));
  }
  return navigator.serviceWorker.ready;
}

/** Requests notification permission, subscribes via PushManager, and registers the subscription. */
export async function enablePush(ctx: PushContext, deps: PushSubscribeDeps = {}): Promise<EnablePushResult> {
  const requestPermission = deps.requestPermission ?? defaultRequestPermission;
  const permission = await requestPermission();
  if (permission !== "granted") {
    return { status: "denied" };
  }

  const api = deps.api ?? notificationsApi;
  const config = await api.getPushConfig(ctx);
  if (!config.enabled || config.vapidPublicKey === null) {
    return { status: "disabled" };
  }

  const getRegistration = deps.getRegistration ?? defaultGetRegistration;
  const registration = await getRegistration();
  let subscription = await registration.pushManager.getSubscription();
  if (subscription === null) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
    });
  }

  const keys = extractKeys(subscription);
  const res = await api.subscribePush(ctx, {
    endpoint: subscription.endpoint,
    keys,
    ...(deps.label !== undefined ? { label: deps.label } : {}),
  });
  return { status: "enabled", id: res.id };
}

/** Deletes this user's subscription on the server and unsubscribes the browser only if no other account uses it. */
export async function disablePush(ctx: PushContext, deps: PushSubscribeDeps = {}): Promise<DisablePushResult> {
  const getRegistration = deps.getRegistration ?? defaultGetRegistration;
  const registration = await getRegistration();
  const subscription = await registration.pushManager.getSubscription();
  if (subscription === null) {
    return { status: "disabled", remaining: 0 };
  }

  const api = deps.api ?? notificationsApi;
  const { remaining } = await api.unsubscribePush(ctx, { endpoint: subscription.endpoint });
  if (remaining === 0) {
    await subscription.unsubscribe();
  }
  return { status: "disabled", remaining };
}

/** Returns whether the browser currently holds an active PushSubscription. */
export async function hasPushSubscription(deps: Pick<PushSubscribeDeps, "getRegistration"> = {}): Promise<boolean> {
  try {
    const getRegistration = deps.getRegistration ?? defaultGetRegistration;
    const registration = await getRegistration();
    const subscription = await registration.pushManager.getSubscription();
    return subscription !== null;
  } catch {
    return false;
  }
}

/**
 * Returns whether the caller's account has a server-side push subscription for this browser's
 * active PushSubscription endpoint.
 */
export async function isPushSubscribed(
  ctx: PushContext,
  deps: Pick<PushSubscribeDeps, "getRegistration"> & { api?: Pick<NotificationsApi, "getPushStatus"> } = {},
): Promise<boolean> {
  let endpoint: string | null;
  try {
    const getRegistration = deps.getRegistration ?? defaultGetRegistration;
    const registration = await getRegistration();
    const subscription = await registration.pushManager.getSubscription();
    endpoint = subscription?.endpoint ?? null;
  } catch {
    return false;
  }
  if (endpoint === null) return false;
  const api = deps.api ?? notificationsApi;
  const res = await api.getPushStatus(ctx, endpoint);
  return res.subscribed;
}
