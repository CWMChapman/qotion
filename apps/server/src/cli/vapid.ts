import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ENV_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../.env");
const DEFAULT_VAPID_SUBJECT = "mailto:admin@example.com";
const VAPID_KEYS = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
type VapidKey = (typeof VAPID_KEYS)[number];

export interface VapidCliOptions {
  envFile: string;
  force: boolean;
}

export interface VapidCliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

/** Generates a P-256 VAPID keypair encoded as base64url (65-byte uncompressed public key + 32-byte private d). */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pubJwk = publicKey.export({ format: "jwk" });
  const privJwk = privateKey.export({ format: "jwk" });
  if (typeof pubJwk.x !== "string" || typeof pubJwk.y !== "string" || typeof privJwk.d !== "string") {
    throw new Error("Unexpected JWK output from P-256 key generation");
  }
  const rawPublic = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(pubJwk.x, "base64url"),
    Buffer.from(pubJwk.y, "base64url"),
  ]);
  return {
    publicKey: rawPublic.toString("base64url"),
    privateKey: privJwk.d,
  };
}

/** Parses `--env-file <path>` and `--force` CLI arguments. */
export function parseVapidArgs(argv: readonly string[]): VapidCliOptions {
  let envFile = DEFAULT_ENV_FILE;
  let force = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === "--") {
      continue; // Node reads `--env-file` itself unless it follows `--`; `pnpm vapid:gen` passes it that way
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--env-file") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error("--env-file requires a path");
      envFile = resolve(value);
      i += 1;
    } else if (arg.startsWith("--env-file=")) {
      envFile = resolve(arg.slice("--env-file=".length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { envFile, force };
}

function matchVapidKey(line: string): VapidKey | null {
  for (const key of VAPID_KEYS) {
    if (line.startsWith(`${key}=`)) return key;
  }
  return null;
}

function updateEnvContent(existing: string, values: Record<VapidKey, string>): { content: string; hadExisting: boolean } {
  const tokens = existing.length === 0 ? [] : existing.split(/(\r?\n)/);
  const seen = new Set<VapidKey>();
  let hadExisting = false;

  for (let i = 0; i < tokens.length; i += 2) {
    const line = tokens[i];
    if (line === undefined) continue;
    const key = matchVapidKey(line);
    if (key !== null) {
      hadExisting = true;
      seen.add(key);
      tokens[i] = `${key}=${values[key]}`;
    }
  }

  let out = tokens.join("");
  const missing = VAPID_KEYS.filter((key) => !seen.has(key));
  if (missing.length > 0) {
    if (out.length > 0 && !out.endsWith("\n")) out += "\n";
    out += missing.map((key) => `${key}=${values[key]}\n`).join("");
  }
  return { content: out, hadExisting };
}

/** Generates VAPID keys and writes only the three `VAPID_*` lines into the target `.env` file (mode 0600). */
export function runVapidCli(
  argv: readonly string[],
  io: VapidCliIo = {
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
  },
): number {
  const opts = parseVapidArgs(argv);
  const existing = existsSync(opts.envFile) ? readFileSync(opts.envFile, "utf8") : "";
  const { publicKey, privateKey } = generateVapidKeys();
  const { content, hadExisting } = updateEnvContent(existing, {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: DEFAULT_VAPID_SUBJECT,
  });

  if (hadExisting && !opts.force) {
    io.stderr(`VAPID_* already set in ${opts.envFile}; pass --force to replace`);
    return 1;
  }

  writeFileSync(opts.envFile, content, { encoding: "utf8", mode: 0o600 });
  chmodSync(opts.envFile, 0o600);
  io.stdout(publicKey);
  return 0;
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  process.exitCode = runVapidCli(process.argv.slice(2));
}
