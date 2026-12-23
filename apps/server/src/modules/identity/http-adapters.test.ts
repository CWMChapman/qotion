import { describe, expect, it } from "vitest";
import { landingPath, publicImage } from "./http-adapters.ts";

describe("publicImage", () => {
  it("passes a bounded https URL and hides anything else (no 500 on an odd stored value)", () => {
    expect(publicImage("https://img.example.com/a.png")).toBe("https://img.example.com/a.png");
    expect(publicImage(null)).toBeNull();
    expect(publicImage("http://img.example.com/a.png")).toBeNull();
    expect(publicImage("https://")).toBeNull();
    expect(publicImage("https://x.example.com/" + "a".repeat(2100))).toBeNull();
  });
});

describe("landingPath", () => {
  it("keeps only the in-app sign-in landing path", () => {
    expect(landingPath("/sign-in/done?new=1")).toBe("/sign-in/done?new=1");
    expect(landingPath("https://evil.example/sign-in/done")).toBe("/sign-in/done");
    expect(landingPath("/elsewhere")).toBeNull();
    expect(landingPath(null)).toBeNull();
  });
});
