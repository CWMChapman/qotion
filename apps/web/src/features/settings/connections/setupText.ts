// Copy-ready text for connecting Claude to this Qotion server. Pure, so the exact strings are tested.

/** The name Claude shows for this server. */
export const SERVER_NAME = "qotion";

export const TRY_PROMPT = "List my Qotion workspaces and the pages I changed this week.";

export type Os = "mac" | "windows";

/** Best guess from the browser; the guide lets people switch. */
export function detectOs(userAgent: string): Os {
  return /windows/i.test(userAgent) ? "windows" : "mac";
}

/**
 * Claude Code: registers the server for every folder (user scope). The URL is single-quoted, which means the same in
 * zsh and PowerShell and keeps zsh from globbing an IPv6 host like `[::1]`.
 */
export function claudeCodeCommand(url: string): string {
  return `claude mcp add --scope user --transport http ${SERVER_NAME} '${url.replaceAll("'", "%27")}'`;
}

/** The same, as a message for someone who is already inside Claude Code. */
export function claudeCodePrompt(url: string): string {
  return `Please connect Qotion for me: run \`${claudeCodeCommand(url)}\`, then tell me to restart Claude Code and type /mcp to sign in.`;
}

/** The Claude Desktop extension, built from apps/desktop-extension. It brings everything it needs, so no Node.js. */
export const DESKTOP_EXTENSION_PATH = "/downloads/qotion.mcpb";

/** True when the server address only works on this computer. */
export function isLoopbackOrigin(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** True for plain `http:` on a non-loopback host: `mcp-remote` refuses it without `--allow-http`. */
export function needsAllowHttp(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && !isLoopbackOrigin(parsed.hostname);
  } catch {
    return false;
  }
}

/** True only for a public HTTPS address on port 443 (the only kind a Claude custom connector can reach). */
export function isPublicHttps(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && (parsed.port === "" || parsed.port === "443");
  } catch {
    return false;
  }
}

/**
 * The `claude_desktop_config.json` snippet: the pinned `mcp-remote` bridge over stdio. Windows needs `cmd /c npx`;
 * an `http:` address on a non-loopback host needs `--allow-http`.
 */
export function claudeDesktopConfig(url: string, os: Os): string {
  const args = ["-y", "mcp-remote@0.17.4", url];
  if (needsAllowHttp(url)) args.push("--allow-http");
  const server =
    os === "windows"
      ? { command: "cmd", args: ["/c", "npx", ...args] }
      : { command: "npx", args };
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: server } }, null, 2);
}
