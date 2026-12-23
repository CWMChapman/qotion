import { describe, expect, it } from "vitest";
import {
  claudeCodeCommand,
  claudeCodePrompt,
  claudeDesktopConfig,
  detectOs,
  isLoopbackOrigin,
  isPublicHttps,
  type Os,
} from "./setupText.ts";

const MCP_URL = "https://notes.example.ts.net/mcp";

interface DesktopConfig {
  mcpServers: Record<string, { command: string; args: string[] }>;
}

function parseConfig(url: string, os: Os): DesktopConfig {
  return JSON.parse(claudeDesktopConfig(url, os)) as DesktopConfig;
}

describe("connection setup text", () => {
  it("adds Claude Code's server for every folder", () => {
    expect(claudeCodeCommand(MCP_URL)).toBe(`claude mcp add --scope user --transport http qotion '${MCP_URL}'`);
    expect(claudeCodeCommand("http://[::1]:3000/mcp")).toBe("claude mcp add --scope user --transport http qotion 'http://[::1]:3000/mcp'");
    expect(claudeCodePrompt(MCP_URL)).toContain(claudeCodeCommand(MCP_URL));
  });

  it("guesses the computer from the browser", () => {
    expect(detectOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("mac");
  });

  it("knows which addresses only work on this computer", () => {
    expect(isLoopbackOrigin("localhost")).toBe(true);
    expect(isLoopbackOrigin("notes.example.ts.net")).toBe(false);
  });

  it("knows which addresses a Claude custom connector can reach", () => {
    expect(isPublicHttps("https://notes.example.test/mcp")).toBe(true);
    expect(isPublicHttps("https://notes.example.test:443/mcp")).toBe(true);
    expect(isPublicHttps("https://notes.example.test:8443/mcp")).toBe(false);
    expect(isPublicHttps("http://notes.example.test/mcp")).toBe(false);
    expect(isPublicHttps("http://localhost:4319/mcp")).toBe(false);
  });

  it.each<{ os: Os }>([{ os: "mac" }, { os: "windows" }])("writes Claude Desktop config that parses as JSON on $os", ({ os }) => {
    const config = parseConfig(MCP_URL, os);
    expect(config.mcpServers["qotion"]?.args).toContain(MCP_URL);
  });

  it("uses npx on Mac and cmd /c npx on Windows", () => {
    expect(parseConfig(MCP_URL, "mac").mcpServers["qotion"]).toEqual({
      command: "npx",
      args: ["-y", "mcp-remote@0.17.4", MCP_URL],
    });
    expect(parseConfig(MCP_URL, "windows").mcpServers["qotion"]).toEqual({
      command: "cmd",
      args: ["/c", "npx", "-y", "mcp-remote@0.17.4", MCP_URL],
    });
  });

  it("allows plain http only for non-loopback hosts", () => {
    expect(parseConfig("http://notes.example.test:4319/mcp", "mac").mcpServers["qotion"]?.args).toContain("--allow-http");
    expect(parseConfig("http://localhost:4319/mcp", "mac").mcpServers["qotion"]?.args).not.toContain("--allow-http");
    expect(parseConfig(MCP_URL, "mac").mcpServers["qotion"]?.args).not.toContain("--allow-http");
  });
});
