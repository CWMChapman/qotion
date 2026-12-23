import { describe, expect, it } from "vitest";
import { AddressError, mcpUrl } from "./address.ts";

describe("Qotion address", () => {
  it.each([
    ["https://notes.example.ts.net/mcp", "https://notes.example.ts.net/mcp"],
    ["  https://notes.example.ts.net/mcp \n", "https://notes.example.ts.net/mcp"],
    ["https://notes.example.ts.net", "https://notes.example.ts.net/mcp"],
    ["https://notes.example.ts.net:8443/", "https://notes.example.ts.net:8443/mcp"],
    ["http://localhost:4319", "http://localhost:4319/mcp"],
    ["http://127.0.0.1:3000/mcp", "http://127.0.0.1:3000/mcp"],
  ])("%j → %s", (raw, expected) => {
    expect(mcpUrl(raw)).toBe(expected);
  });

  it.each(["", "notes.example.ts.net", "http://notes.example.ts.net/mcp", "ftp://localhost/mcp"])("refuses %j", (raw) => {
    expect(() => mcpUrl(raw)).toThrow(AddressError);
  });
});
