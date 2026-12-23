import { describe, expect, it, vi } from "vitest";
import { buildPrecacheList } from "../../../vite/sw-plugin.ts";
import { onUpdateRequired } from "../../common/offline/pending.ts";
import {
  checkMinClientVersion,
  registerServiceWorker,
  type SwContainerLike,
  type SwRegistrationLike,
  type SwWorkerLike,
} from "./register.ts";

describe("checkMinClientVersion", () => {
  it("emits update required when client version is below minClientVersion", async () => {
    const onUpdate = vi.fn();
    const unsub = onUpdateRequired(onUpdate);
    try {
      const outdated = await checkMinClientVersion(async () => ({ minClientVersion: "0.2.0" }), "0.1.0");
      expect(outdated).toBe(true);
      expect(onUpdate).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it("does not emit update required when client version equals or exceeds minClientVersion", async () => {
    const onUpdate = vi.fn();
    const unsub = onUpdateRequired(onUpdate);
    try {
      const equal = await checkMinClientVersion(async () => ({ minClientVersion: "0.2.0" }), "0.2.0");
      const newer = await checkMinClientVersion(async () => ({ minClientVersion: "0.2.0" }), "0.3.0");
      expect(equal).toBe(false);
      expect(newer).toBe(false);
      expect(onUpdate).not.toHaveBeenCalled();
    } finally {
      unsub();
    }
  });

  it("returns false without emitting when fetchMeta fails", async () => {
    const notifyUpdate = vi.fn();
    const result = await checkMinClientVersion(
      async () => {
        throw new TypeError("offline");
      },
      "0.1.0",
      notifyUpdate,
    );
    expect(result).toBe(false);
    expect(notifyUpdate).not.toHaveBeenCalled();
  });
});

describe("registerServiceWorker", () => {
  it("registers /sw.js as module with scope / and emits when a worker is waiting", async () => {
    const waitingWorker: SwWorkerLike = {
      state: "installed",
      postMessage: vi.fn(),
      addEventListener: vi.fn(),
    };
    const registration: SwRegistrationLike = {
      waiting: waitingWorker,
      installing: null,
      addEventListener: vi.fn(),
    };
    const register = vi.fn(async () => registration);
    const container: SwContainerLike = { controller: {}, register };
    const notifyUpdate = vi.fn();

    await registerServiceWorker({ container, notifyUpdate });

    expect(register).toHaveBeenCalledWith("/sw.js", { type: "module", scope: "/" });
    expect(notifyUpdate).toHaveBeenCalledTimes(1);
  });

  it("emits when an updatefound installing worker reaches installed with an active controller", async () => {
    let stateListener: (() => void) | undefined;
    const installingWorker: {
      state: string;
      postMessage: () => void;
      addEventListener: (type: "statechange", listener: () => void) => void;
    } = {
      state: "installing",
      postMessage: vi.fn(),
      addEventListener: (_type, listener) => {
        stateListener = listener;
      },
    };
    let updateFoundListener: (() => void) | undefined;
    const registration: SwRegistrationLike = {
      waiting: null,
      installing: installingWorker,
      addEventListener: (_type, listener) => {
        updateFoundListener = listener;
      },
    };
    const container: SwContainerLike = {
      controller: {},
      register: vi.fn(async () => registration),
    };
    const notifyUpdate = vi.fn();

    await registerServiceWorker({ container, notifyUpdate });
    expect(notifyUpdate).not.toHaveBeenCalled();

    updateFoundListener?.();
    installingWorker.state = "installed";
    stateListener?.();
    expect(notifyUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("buildPrecacheList", () => {
  it("contains /index.html and built assets, never /, sw.js, or source maps", () => {
    const precache = buildPrecacheList({
      "index.html": { fileName: "index.html", type: "asset" },
      "assets/index-abc123.js": { fileName: "assets/index-abc123.js", type: "chunk" },
      "assets/index-abc123.js.map": { fileName: "assets/index-abc123.js.map", type: "asset" },
      "sw.js": { fileName: "sw.js", type: "chunk" },
      "/": { fileName: "/", type: "asset" },
    });

    expect(precache).toContain("/index.html");
    expect(precache).toContain("/assets/index-abc123.js");
    expect(precache).not.toContain("/");
    expect(precache).not.toContain("/sw.js");
    expect(precache).not.toContain("/assets/index-abc123.js.map");
  });
});
