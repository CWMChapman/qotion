import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { generateVapidKeys } from "../../src/cli/vapid.ts";
import { loadEnv } from "../../src/env.ts";

interface ComposeService {
  image?: string;
  profiles?: string[];
  environment?: Record<string, string>;
  cap_drop?: string[];
  security_opt?: string[];
  read_only?: boolean;
  tmpfs?: string[];
  ports?: (string | { host_ip?: string })[];
  volumes?: string[];
}

interface ComposeFile {
  services: Record<string, ComposeService>;
  networks: { tn: { ipam: { config: { subnet: string; gateway: string }[] } } };
}

const composePath = fileURLToPath(new URL("../../../../compose.yaml", import.meta.url));
const text = readFileSync(composePath, "utf8");
const compose = parse(text) as ComposeFile;
const services = Object.entries(compose.services);

describe("compose.yaml", () => {
  it("publishes only on loopback", () => {
    const published = services.flatMap(([name, svc]) =>
      (svc.ports ?? []).map((port) => ({ name, port })),
    );
    expect(published.length).toBeGreaterThan(0);
    for (const { name, port } of published) {
      const value = typeof port === "string" ? port : (port.host_ip ?? "");
      expect(value, `${name} port ${JSON.stringify(port)}`).toMatch(/^127\.0\.0\.1:/);
    }
  });

  it.each(["POSTGRES_PASSWORD", "MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD"])(
    "%s is required with :?",
    (name) => {
      expect(text).toContain(`\${${name}:?`);
      expect(text).not.toMatch(new RegExp(`\\$\\{${name}(:-|\\})`));
    },
  );

  it("mailpit is in the dev profile", () => {
    expect(compose.services.mailpit?.profiles).toEqual(expect.arrayContaining(["dev"]));
  });

  it("no service sets TEST_AUTH", () => {
    expect(text).not.toMatch(/TEST_AUTH/);
    for (const [, svc] of services) {
      expect(Object.keys(svc.environment ?? {})).not.toContain("TEST_AUTH");
    }
  });

  it("app TRUST_PROXY equals the tn network gateway", () => {
    const gateway = compose.networks.tn.ipam.config[0]?.gateway;
    expect(compose.services.app?.environment?.TRUST_PROXY).toBe(gateway);
    expect(gateway).toBe("172.31.250.1");
  });

  it("app keeps uploaded files in a host bind mount at the STORAGE dir", () => {
    const app = compose.services.app;
    expect(app?.environment?.STORAGE).toBe("local:/app/.data/files");
    expect(app?.volumes).toContain("${QOTION_FILES_DIR:-${HOME}/qotion-data/files}:/app/.data/files");
  });

  it("validates with docker compose when docker is on PATH", () => {
    const result = spawnSync("docker", ["compose", "-f", composePath, "config", "-q"], {
      env: {
        // eslint-disable-next-line no-restricted-syntax -- docker needs the host PATH/HOME; only the three required vars are set here
        ...process.env,
        POSTGRES_PASSWORD: "test-only",
        MINIO_ROOT_USER: "test-only",
        MINIO_ROOT_PASSWORD: "test-only",
      },
      encoding: "utf8",
    });
    const spawnError = result.error as NodeJS.ErrnoException | undefined;
    if (spawnError?.code === "ENOENT") {
      console.info("docker absent: skipping docker compose config");
      return;
    }
    expect(result.status).toBe(0);
  });

  it("the app pins the production-only values a copied dev .env must not override (S3)", () => {
    const env = compose.services.app?.environment;
    expect(env?.API_DOCS).toBe("off");
    expect(env?.WEB_DIST_DIR).toBe("/app/web");
    expect(env?.NODE_ENV).toBe("production");
  });

  it("the app container drops every capability, forbids new privileges and has a read-only root (S5)", () => {
    const app = compose.services.app;
    expect(app?.cap_drop).toContain("ALL");
    expect(app?.security_opt).toContain("no-new-privileges:true");
    expect(app?.read_only).toBe(true);
    expect(app?.tmpfs).toContain("/tmp");
  });

  it.each(["db", "mailpit"])("%s image is pinned by digest (S5)", (name) => {
    expect(compose.services[name]?.image).toMatch(/@sha256:[0-9a-f]{64}$/);
  });
});

describe(".env.example through compose (S3)", () => {
  const dotEnv = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const line of readFileSync(fileURLToPath(new URL("../../../../.env.example", import.meta.url)), "utf8").split("\n")) {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
      if (match?.[1] !== undefined) out[match[1]] = match[2] ?? "";
    }
    return out;
  };

  it("sets none of the dev-only keys that would reach the production container", () => {
    const keys = Object.keys(dotEnv());
    for (const key of ["NODE_ENV", "HOST", "PORT", "DATABASE_URL", "API_DOCS", "WEB_DIST_DIR"]) expect(keys).not.toContain(key);
  });

  const containerEnv = (extra: Record<string, string>) => {
    const vapid = generateVapidKeys();
    const filledIn: Record<string, string> = {
      ...dotEnv(),
      BETTER_AUTH_SECRET: "a".repeat(40),
      INVITE_SECRET: "b".repeat(40),
      POSTGRES_PASSWORD: "pw",
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: "mailto:admin@example.com",
      ...extra,
    };
    const fromCompose = Object.fromEntries(
      Object.entries(compose.services.app?.environment ?? {}).map(([key, value]) => [
        key,
        value
          .replace(/\$\{POSTGRES_PASSWORD:\?[^}]*\}/, "pw")
          .replace("${APP_URL:-http://localhost:${APP_PORT:-3000}}", filledIn.APP_URL ?? "http://localhost:3000"),
      ]),
    );
    // compose: `environment` wins over `env_file`.
    return loadEnv({ ...filledIn, ...fromCompose });
  };

  it("copied to .env and filled in as the runbook says, the container env boots in production with docs off", () => {
    const env = containerEnv({ APP_URL: "https://notes.example.ts.net" });
    expect(env.nodeEnv).toBe("production");
    expect(env.appUrl).toBe("https://notes.example.ts.net");
    expect(env.apiDocs).toBe(false);
    expect(env.webDistDir).toBe("/app/web");
  });

  it("boots a local release build on loopback when APP_URL is not set", () => {
    expect(containerEnv({}).appUrl).toBe("http://localhost:3000");
  });
});
