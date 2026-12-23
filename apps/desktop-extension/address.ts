// Turns whatever people paste as the "Qotion address" into the MCP endpoint URL, or explains what is wrong.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** Thrown with a message meant for the person who pasted the address (Claude Desktop shows it in the log). */
export class AddressError extends Error {}

/** Trims, accepts the bare Qotion origin as well as …/mcp, and refuses http except on this computer. */
export function mcpUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AddressError(`"${raw}" is not a web address. Copy it from Settings → Connections in Qotion.`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname))) {
    throw new AddressError(`${url.origin} must start with https:// (plain http only works for localhost).`);
  }
  if (url.pathname === "/" || url.pathname === "") url.pathname = "/mcp";
  return url.href;
}
