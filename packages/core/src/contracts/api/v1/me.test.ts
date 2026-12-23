import { describe, expect, it } from "vitest";
import { DISPLAY_NAME_MAX, UpdateMeRequest } from "./me.ts";

describe("UpdateMeRequest", () => {
  it("trims the name", () => {
    expect(UpdateMeRequest.parse({ name: "  Ada  " })).toEqual({ name: "Ada" });
  });

  it("accepts 1 to DISPLAY_NAME_MAX characters and rejects the rest", () => {
    expect(DISPLAY_NAME_MAX).toBe(80);
    expect(UpdateMeRequest.safeParse({ name: "a" }).success).toBe(true);
    expect(UpdateMeRequest.safeParse({ name: "a".repeat(80) }).success).toBe(true);
    expect(UpdateMeRequest.safeParse({ name: "" }).success).toBe(false);
    expect(UpdateMeRequest.safeParse({ name: " \t " }).success).toBe(false);
    expect(UpdateMeRequest.safeParse({ name: "a".repeat(81) }).success).toBe(false);
  });

  it("rejects fields other than name", () => {
    expect(UpdateMeRequest.safeParse({ name: "Ada", email: "ada@example.com" }).success).toBe(false);
  });
});
