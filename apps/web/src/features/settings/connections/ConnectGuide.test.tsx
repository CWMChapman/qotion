// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ConnectGuide } from "./ConnectGuide.tsx";

afterEach(cleanup);

interface DesktopConfig {
  mcpServers: Record<string, { command: string; args: string[] }>;
}

function desktopConfig(): DesktopConfig {
  return JSON.parse(screen.getByLabelText("Claude Desktop config").textContent ?? "") as DesktopConfig;
}

describe("ConnectGuide", () => {
  it("starts on Claude Code with the command for this server", () => {
    render(<ConnectGuide />);
    expect(screen.getByRole("tab", { name: "Claude Code" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByLabelText(/^Command for/).textContent).toBe(
      `claude mcp add --scope user --transport http qotion '${location.origin}/mcp'`,
    );
  });

  it("switches app by click and arrow key, and computer by the picker", async () => {
    const user = userEvent.setup();
    render(<ConnectGuide />);
    await user.click(screen.getByRole("button", { name: "Windows" }));
    expect(screen.getByLabelText("Command for PowerShell")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Mac" }));
    expect(screen.getByLabelText("Command for Terminal")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Claude Desktop" }));
    screen.getByRole("tab", { name: "Claude Desktop" }).focus();
    await user.keyboard("{ArrowLeft}");
    const codeTab = screen.getByRole("tab", { name: "Claude Code" });
    expect(codeTab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(codeTab);
  });

  it("offers Claude Desktop the config route, with the extension as the secondary option", async () => {
    const user = userEvent.setup();
    render(<ConnectGuide />);
    await user.click(screen.getByRole("tab", { name: "Claude Desktop" }));
    expect(screen.getByRole("link", { name: "Download the Qotion extension" }).getAttribute("href")).toBe(
      "/downloads/qotion.mcpb",
    );
    expect(desktopConfig().mcpServers["qotion"]).toEqual({
      command: "npx",
      args: ["-y", "mcp-remote@0.17.4", `${location.origin}/mcp`],
    });
    // The OS picker is offered for Desktop too, and the terminal command belongs to Claude Code only.
    expect(screen.getByRole("button", { name: "Windows" })).toBeTruthy();
    expect(screen.queryByLabelText(/^Command for/)).toBeNull();
    expect(screen.queryByLabelText("Qotion address")).toBeNull();
  });

  it("writes the Windows config after switching the computer", async () => {
    const user = userEvent.setup();
    render(<ConnectGuide />);
    await user.click(screen.getByRole("tab", { name: "Claude Desktop" }));
    await user.click(screen.getByRole("button", { name: "Windows" }));
    expect(desktopConfig().mcpServers["qotion"]).toEqual({
      command: "cmd",
      args: ["/c", "npx", "-y", "mcp-remote@0.17.4", `${location.origin}/mcp`],
    });
  });
});
