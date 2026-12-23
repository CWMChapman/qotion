import { describe, expect, it } from "vitest";
import { randomUuid, uuidV4FromBytes } from "./randomUuid.ts";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("randomUuid", () => {
  it("formats bytes as a v4 uuid", () => {
    expect(uuidV4FromBytes(new Uint8Array(16))).toBe("00000000-0000-4000-8000-000000000000");
    expect(uuidV4FromBytes(new Uint8Array(16).fill(255))).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("works when crypto.randomUUID is missing (insecure origin)", () => {
    const insecure = { getRandomValues: <T extends ArrayBufferView>(a: T): T => { new Uint8Array(a.buffer).fill(7); return a; } };
    expect(randomUuid(insecure)).toMatch(V4);
  });

  it("uses crypto.randomUUID when present", () => {
    const secure = { randomUUID: () => "11111111-1111-4111-8111-111111111111" as const, getRandomValues: <T extends ArrayBufferView>(a: T): T => a };
    expect(randomUuid(secure)).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("default crypto yields unique v4 ids", () => {
    expect(randomUuid()).toMatch(V4);
    expect(randomUuid()).not.toBe(randomUuid());
  });
});
