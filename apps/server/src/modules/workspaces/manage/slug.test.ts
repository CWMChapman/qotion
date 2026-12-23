import { UserId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { deriveWorkspaceId } from "./derive-id.ts";
import { nextFreeSlug, slugify } from "./slug.ts";

describe("slugify", () => {
  it.each([
    { name: "Design Team", expected: "design-team" },
    { name: "  Hello,   World!  ", expected: "hello-world" },
    { name: "Café & Crème", expected: "cafe-creme" },
    { name: "🎨🚀✨", expected: "workspace" },
    { name: "日本語", expected: "workspace" },
    { name: "", expected: "workspace" },
    { name: "---", expected: "workspace" },
    { name: "a".repeat(50), expected: "a".repeat(40) },
    { name: `${"a".repeat(39)}-b`, expected: "a".repeat(39) },
  ])("slugify($name) -> $expected", ({ name, expected }) => {
    const slug = slugify(name);
    expect(slug).toBe(expected);
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});

describe("nextFreeSlug", () => {
  it.each([
    { base: "design", taken: [], expected: "design" },
    { base: "design", taken: ["other"], expected: "design" },
    { base: "design", taken: ["design"], expected: "design-2" },
    { base: "design", taken: ["design", "design-2"], expected: "design-3" },
    { base: "design", taken: ["design", "design-3"], expected: "design-2" },
  ])("nextFreeSlug($base, $taken) -> $expected", ({ base, taken, expected }) => {
    expect(nextFreeSlug(base, new Set(taken))).toBe(expected);
  });
});

describe("deriveWorkspaceId", () => {
  const userA = UserId.parse("01950000-0000-7000-8000-000000000001");
  const userB = UserId.parse("01950000-0000-7000-8000-000000000002");

  it("is deterministic for the same (userId, clientMutationId) and differs across inputs", () => {
    const a1 = deriveWorkspaceId(userA, "mut-1");
    const a1Again = deriveWorkspaceId(userA, "mut-1");
    const a2 = deriveWorkspaceId(userA, "mut-2");
    const b1 = deriveWorkspaceId(userB, "mut-1");

    expect(a1).toBe(a1Again);
    expect(a1).not.toBe(a2);
    expect(a1).not.toBe(b1);
    expect(a1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});
