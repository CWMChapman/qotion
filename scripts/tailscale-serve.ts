// Fronts the local app with Tailscale serve (HTTPS on the tailnet). Never Funnel: public exposure is a separate decision (docs/ops/tailscale.md).
// Usage: node scripts/tailscale-serve.ts <serve|off|status> [443|8443|10000]   (APP_PORT, default 3000)
// The HTTPS port defaults to 443; use 8443 or 10000 when 443 already serves something else on this machine.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function parsePort(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new Error(`invalid port: ${raw}`);
  const port = Number(raw);
  if (port < 1 || port > 65535) throw new Error(`port out of range: ${raw}`);
  return port;
}

/** Tailscale Serve offers HTTPS only on these ports. */
const HTTPS_PORTS = ["443", "8443", "10000"] as const;

export function parseHttpsPort(raw: string | undefined): string {
  const port = raw ?? "443";
  if (!HTTPS_PORTS.some((p) => p === port)) throw new Error(`HTTPS port must be one of ${HTTPS_PORTS.join(", ")}: ${port}`);
  return port;
}

export function buildArgs(cmd: string, port: number, httpsPort = "443"): string[] {
  switch (cmd) {
    case "serve":
      return ["serve", "--bg", `--https=${httpsPort}`, `http://127.0.0.1:${port}`];
    case "off":
      return ["serve", `--https=${httpsPort}`, "off"];
    case "status":
      return ["serve", "status"];
    default:
      throw new Error(`unknown command: ${cmd} (expected serve|off|status)`);
  }
}

function main(argv: readonly string[], env: NodeJS.ProcessEnv): void {
  const cmd = argv[0];
  if (cmd === undefined) throw new Error("usage: tailscale-serve.ts <serve|off|status> [443|8443|10000]");
  const args = buildArgs(cmd, parsePort(env.APP_PORT ?? "3000"), parseHttpsPort(argv[1]));
  execFileSync("tailscale", args, { stdio: "inherit" });
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    main(process.argv.slice(2), process.env);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
