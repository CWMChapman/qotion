import { describe, expect, it, vi } from "vitest";
import { silenceOnDestroy } from "./staleViewGuard.ts";

describe("silenceOnDestroy", () => {
  it("keeps dispatch live until the destroy callback runs, then makes it a no-op", () => {
    const original = vi.fn();
    const view = { dispatch: original as (tr: never) => void };
    const destroy = silenceOnDestroy(view);

    view.dispatch({} as never);
    expect(original).toHaveBeenCalledTimes(1);

    destroy();
    view.dispatch({} as never);
    expect(original).toHaveBeenCalledTimes(1);
  });
});
