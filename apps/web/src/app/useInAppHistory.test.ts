import { describe, expect, it } from "vitest";
import { nextDepth, type NavDepth } from "../common/routing/navDepth.ts";

const start: NavDepth = { v: 1, current: 0, byKey: {} };

describe("nextDepth", () => {
  it("grows on push, keeps on replace, and returns to a known entry's depth", () => {
    const a = nextDepth(start, { key: "a", action: "push" });
    const b = nextDepth(a, { key: "b", action: "push" });
    expect(b.current).toBe(2);
    expect(nextDepth(b, { key: "b2", action: "replace" }).current).toBe(2);
    const back = nextDepth(b, { key: "a", action: "pop" });
    expect(back.current).toBe(1);
    expect(nextDepth(back, { key: "b", action: "pop" }).current).toBe(2);
  });

  it("is 0 on the document's first entry, also after pushes", () => {
    const a = nextDepth(start, { key: "a", action: "push" });
    const b = nextDepth(a, { key: "b", action: "push" });
    expect(nextDepth(b, { key: "initial", action: "pop" }).current).toBe(0);
    expect(nextDepth(start, { key: "initial", action: "push" }).current).toBe(0);
  });
});
