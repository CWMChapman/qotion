import { describe, expect, it } from "vitest";
import { changedBlockIds } from "./changed-blocks.ts";

const row = (id: string, content: unknown, props: unknown = {}) => ({ id, type: "paragraph", props, content });

describe("changedBlockIds", () => {
  it("reports new and edited blocks, ignoring key order and untouched blocks", () => {
    const previous = new Map([
      ["same", '["paragraph",{"a":1,"b":2},[{"styles":{},"text":"x","type":"text"}]]'],
      ["edited", '["paragraph",{},[{"styles":{},"text":"old","type":"text"}]]'],
    ]);
    const next = [
      row("same", [{ styles: {}, text: "x", type: "text" }], { b: 2, a: 1 }),
      row("edited", [{ type: "text", text: "new", styles: {} }]),
      row("added", []),
    ];
    expect([...changedBlockIds(previous, next)].sort()).toEqual(["added", "edited"]);
  });
});
