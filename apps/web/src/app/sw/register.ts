import { emitUpdateRequired } from "../../common/offline/pending.ts";
import { CLIENT_VERSION, isVersionBelow } from "./version.ts";

export interface SwWorkerLike {
  readonly state: string;
  postMessage(message: unknown): void;
  addEventListener(type: "statechange", listener: () => void): void;
}

export interface SwRegistrationLike {
  readonly waiting: SwWorkerLike | null;
  readonly installing: SwWorkerLike | null;
  addEventListener(type: "updatefound", listener: () => void): void;
}

export interface SwContainerLike {
  readonly controller: unknown;
  register(scriptURL: string, options?: { readonly type?: "classic" | "module"; readonly scope?: string }): Promise<SwRegistrationLike>;
}

export interface RegisterSwOptions {
  readonly container?: SwContainerLike | null;
  readonly notifyUpdate?: () => void;
}

function defaultSwContainer(): SwContainerLike | null {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  return navigator.serviceWorker;
}

function watchInstallingWorker(
  worker: SwWorkerLike,
  container: SwContainerLike,
  notifyUpdate: () => void,
): void {
  worker.addEventListener("statechange", () => {
    if (worker.state === "installed" && container.controller !== null) {
      notifyUpdate();
    }
  });
}

/** Registers `/sw.js` as a module worker scoped to `/` and emits update-required when a waiting worker is present. */
export async function registerServiceWorker(
  options: RegisterSwOptions = {},
): Promise<SwRegistrationLike | null> {
  const container = options.container !== undefined ? options.container : defaultSwContainer();
  if (!container) return null;

  const notifyUpdate = options.notifyUpdate ?? emitUpdateRequired;
  const registration = await container.register("/sw.js", { type: "module", scope: "/" });

  if (registration.waiting !== null) {
    notifyUpdate();
  }

  registration.addEventListener("updatefound", () => {
    const installing = registration.installing;
    if (installing !== null) {
      watchInstallingWorker(installing, container, notifyUpdate);
    }
  });

  return registration;
}

/** Posts `SKIP_WAITING` to a waiting service worker if one exists. */
export function activateWaitingWorker(registration: SwRegistrationLike | null): void {
  if (registration?.waiting) {
    registration.waiting.postMessage({ type: "SKIP_WAITING" });
  }
}

/** Checks `/api/v1/meta` `minClientVersion` against the running client version and emits update-required if outdated. */
export async function checkMinClientVersion(
  fetchMeta: () => Promise<{ readonly minClientVersion: string }>,
  currentVersion: string = CLIENT_VERSION,
  notifyUpdate: () => void = emitUpdateRequired,
): Promise<boolean> {
  try {
    const meta = await fetchMeta();
    if (isVersionBelow(currentVersion, meta.minClientVersion)) {
      notifyUpdate();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
