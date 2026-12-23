import { afterEach, describe, expect, it } from "vitest";
import { reportUnreachable, resetConnectivity } from "../../../common/offline/connectivity.ts";
import { collabRetry } from "./createProvider.ts";

describe("collabRetry", () => {
  afterEach(() => resetConnectivity());

  it("connects at once while all is well, and waits before the first try after a failure", () => {
    const calm = collabRetry();
    expect(calm.initialDelay).toBe(0);
    reportUnreachable("collab");
    const failing = collabRetry();
    expect(failing.initialDelay).toBe(failing.delay);
    expect(failing.initialDelay).toBeGreaterThan(0);
  });
});
