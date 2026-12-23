import { Uuid } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { createIdGenerator, newId, type IdSource } from "./ids.ts";

function seededSource(nowMs: () => number): IdSource {
  let state = 12345;
  return {
    nowMs,
    random: (n) => {
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) {
        state = (state * 1103515245 + 12345) % 2147483648;
        out[i] = state >> 8;
      }
      return out;
    },
  };
}

describe("newId", () => {
  it("makes UUIDv7 ids that pass Uuid", () => {
    const id = newId();
    expect(Uuid.safeParse(id).success).toBe(true);
    expect(id[14]).toBe("7");
    expect(id).toBe(id.toLowerCase());
  });

  it("1,000 ids match Uuid, carry version 7 and sort in generation order at a fixed clock", () => {
    const gen = createIdGenerator(seededSource(() => 1_800_000_000_000));
    const ids = Array.from({ length: 1000 }, gen);
    expect(new Set(ids).size).toBe(1000);
    for (const id of ids) {
      expect(Uuid.safeParse(id).success).toBe(true);
      expect(id[14]).toBe("7");
      expect("89ab").toContain(id[19]);
    }
    expect([...ids].sort()).toEqual(ids);
  });

  it("sorts across clock steps and encodes the timestamp", () => {
    let t = 1_800_000_000_000;
    const gen = createIdGenerator(seededSource(() => t));
    const ids: string[] = [];
    for (let i = 0; i < 300; i += 1) {
      t += i % 3 === 0 ? 1 : 0;
      ids.push(gen());
    }
    expect([...ids].sort()).toEqual(ids);
    const first = ids[0] ?? "";
    expect(Number.parseInt(first.replaceAll("-", "").slice(0, 12), 16)).toBe(1_800_000_000_001);
  });

  it("stays ordered when the clock goes backwards", () => {
    const times = [5000, 4000, 4000];
    const gen = createIdGenerator(seededSource(() => times.shift() ?? 4000));
    const ids = [gen(), gen(), gen()];
    expect([...ids].sort()).toEqual(ids);
  });
});
