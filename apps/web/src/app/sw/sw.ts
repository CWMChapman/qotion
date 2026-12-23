import {
  registerPushHandlers,
  type SwClients,
  type SwNotificationEvent,
  type SwPushEvent,
  type SwRegistration,
} from "./push.ts";
import { cacheName, classify, isCacheableResponse } from "./rules.ts";
import { BUILD_ID } from "./version.ts";

interface SwExtendableEvent {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwFetchEvent extends SwExtendableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response> | Response): void;
}

interface SwMessageEvent {
  readonly data: unknown;
}

interface SwGlobal {
  readonly location: { readonly origin: string };
  readonly registration: SwRegistration;
  readonly clients: SwClients & { claim(): Promise<void> };
  readonly __TN_PRECACHE?: readonly string[];
  skipWaiting(): Promise<void>;
  addEventListener(type: "install", listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: "activate", listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: SwFetchEvent) => void): void;
  addEventListener(type: "message", listener: (event: SwMessageEvent) => void): void;
  addEventListener(type: "push", listener: (event: SwPushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (event: SwNotificationEvent) => void): void;
}

function isSwGlobal(target: unknown): target is SwGlobal {
  return (
    typeof target === "object" &&
    target !== null &&
    "skipWaiting" in target &&
    "clients" in target &&
    "registration" in target &&
    "addEventListener" in target
  );
}

function isSkipWaitingMessage(data: unknown): boolean {
  return typeof data === "object" && data !== null && "type" in data && data.type === "SKIP_WAITING";
}

function readPrecacheList(sw: SwGlobal): string[] {
  const raw = Array.isArray(sw.__TN_PRECACHE) ? sw.__TN_PRECACHE : [];
  const urls = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && item.length > 0 && item !== "/") {
      urls.add(item);
    }
  }
  return [...urls];
}

async function precacheShell(sw: SwGlobal, activeCache: string): Promise<void> {
  const urls = readPrecacheList(sw);
  if (urls.length === 0) return;
  const cache = await caches.open(activeCache);
  await cache.addAll(urls);
}

async function cleanupOldCaches(sw: SwGlobal, activeCache: string): Promise<void> {
  const keys = await caches.keys();
  await Promise.all(keys.filter((key) => key !== activeCache).map((key) => caches.delete(key)));
  await sw.clients.claim();
}

/** The cached copy to serve when a proxy answers for a server that is down (502, 503, 504). */
async function matchIfGatewayDown(response: Response, cache: Cache, key: RequestInfo): Promise<Response | undefined> {
  return [502, 503, 504].includes(response.status) ? cache.match(key) : undefined;
}

async function handleNavigation(request: Request, activeCache: string): Promise<Response> {
  const cache = await caches.open(activeCache);
  try {
    const response = await fetch(request);
    if (isCacheableResponse(response) && new URL(request.url).pathname === "/index.html") {
      await cache.put("/index.html", response.clone());
    }
    return (await matchIfGatewayDown(response, cache, "/index.html")) ?? response;
  } catch (err) {
    const fallback = await cache.match("/index.html");
    if (fallback) return fallback;
    throw err;
  }
}

async function handleCacheFirst(request: Request, activeCache: string): Promise<Response> {
  const cache = await caches.open(activeCache);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheableResponse(response)) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function handleNetworkFirst(request: Request, activeCache: string): Promise<Response> {
  const cache = await caches.open(activeCache);
  try {
    const response = await fetch(request);
    if (isCacheableResponse(response)) {
      await cache.put(request, response.clone());
    }
    return (await matchIfGatewayDown(response, cache, request)) ?? response;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;
  }
}

function isApiRead(request: Request, origin: string): boolean {
  const url = new URL(request.url);
  return request.method === "GET" && url.origin === origin && url.pathname.startsWith("/api/");
}

/** The longest a relayed write holds back API reads. */
const RELAY_WAIT_MS = 3000;

/** Resolves when the write succeeds or fails, or after RELAY_WAIT_MS, so a stalled write cannot freeze reads. */
function settledOrTimedOut(write: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, RELAY_WAIT_MS);
    void write.then(done, done);
  });
}

function registerServiceWorkerListeners(sw: SwGlobal): void {
  const activeCache = cacheName(BUILD_ID);

  sw.addEventListener("install", (event) => {
    event.waitUntil(precacheShell(sw, activeCache));
  });

  sw.addEventListener("activate", (event) => {
    event.waitUntil(cleanupOldCaches(sw, activeCache));
  });

  /** Writes the worker is sending for a page that is gone: the next page's reads wait for them. */
  const relays = new Set<Promise<void>>();

  sw.addEventListener("fetch", (event) => {
    const strategy = classify({
      url: new URL(event.request.url),
      method: event.request.method,
      mode: event.request.mode,
      origin: sw.location.origin,
      keepalive: event.request.keepalive,
    });
    if (strategy === "bypass") {
      if (relays.size > 0 && isApiRead(event.request, sw.location.origin)) {
        event.respondWith(Promise.all([...relays]).then(() => fetch(event.request)));
      }
      return;
    }
    if (strategy === "relay") {
      const sent = fetch(event.request);
      const held = settledOrTimedOut(sent);
      relays.add(held);
      void held.then(() => relays.delete(held));
      event.respondWith(sent);
      return;
    }
    if (strategy === "navigation") {
      event.respondWith(handleNavigation(event.request, activeCache));
      return;
    }
    if (strategy === "static-immutable") {
      event.respondWith(handleCacheFirst(event.request, activeCache));
      return;
    }
    event.respondWith(handleNetworkFirst(event.request, activeCache));
  });

  sw.addEventListener("message", (event) => {
    if (isSkipWaitingMessage(event.data)) {
      void sw.skipWaiting();
    }
  });

  registerPushHandlers(sw);
}

const runtimeGlobal: unknown = globalThis;
if (isSwGlobal(runtimeGlobal)) {
  registerServiceWorkerListeners(runtimeGlobal);
}
