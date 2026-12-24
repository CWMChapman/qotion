import { randomBytes } from "node:crypto";
import { z } from "zod";
import { optional, type NodeEnv } from "./env-schema.ts";

// Sign-in settings: secrets, Google OAuth, the operator's own OpenID Connect provider and who may sign up.

export type SignupMode =
  | { kind: "open" }
  | { kind: "invite-only" }
  | { kind: "domains"; domains: string[] };

export const authEnvFields = {
  BETTER_AUTH_SECRET: optional(z.string().min(1)),
  INVITE_SECRET: optional(z.string().min(1)),
  GOOGLE_CLIENT_ID: optional(z.string().min(1)),
  GOOGLE_CLIENT_SECRET: optional(z.string().min(1)),
  SIGNUP_MODE: optional(z.string().min(1)),
  OIDC_ISSUER: optional(z.url({ protocol: /^https?$/ })),
  OIDC_CLIENT_ID: optional(z.string().min(1)),
  OIDC_CLIENT_SECRET: optional(z.string().min(1)),
  OIDC_NAME: optional(z.string().trim().min(1).max(40)),
};

type AuthSource = z.infer<z.ZodObject<typeof authEnvFields>>;

function parseSignupMode(raw: string | undefined): SignupMode | null {
  if (raw === undefined || raw === "open") return { kind: "open" };
  if (raw === "invite-only") return { kind: "invite-only" };
  if (!raw.startsWith("domain:")) return null;
  const list = raw.slice("domain:".length).split(",");
  const domains: string[] = [];
  for (const item of list) {
    const trimmed = item.trim().toLowerCase();
    if (trimmed.length === 0) return null;
    domains.push(trimmed);
  }
  return domains.length > 0 ? { kind: "domains", domains } : null;
}

export function resolveSecret(opts: {
  key: "BETTER_AUTH_SECRET" | "INVITE_SECRET";
  raw: string | undefined;
  nodeEnv: NodeEnv;
  errors: Set<string>;
}): string {
  const { key, raw, nodeEnv, errors } = opts;
  if (raw === undefined) {
    if (nodeEnv === "production") {
      errors.add(key);
      return "";
    }
    if (nodeEnv === "development") {
      console.warn(`${key} is unset; using a random per-process secret`);
    }
    return randomBytes(32).toString("hex");
  }
  if (nodeEnv !== "test" && raw.toLowerCase().includes("change-me")) {
    errors.add(key);
  }
  if (nodeEnv === "production" && raw.length < 32) {
    errors.add(key);
  }
  return raw;
}

export function resolveGoogle(s: AuthSource, errors: Set<string>): { clientId: string; clientSecret: string } | null {
  if (s.GOOGLE_CLIENT_ID === undefined && s.GOOGLE_CLIENT_SECRET === undefined) return null;
  if (s.GOOGLE_CLIENT_ID === undefined) errors.add("GOOGLE_CLIENT_ID");
  if (s.GOOGLE_CLIENT_SECRET === undefined) errors.add("GOOGLE_CLIENT_SECRET");
  return { clientId: s.GOOGLE_CLIENT_ID ?? "", clientSecret: s.GOOGLE_CLIENT_SECRET ?? "" };
}

/** An OpenID Connect provider of the operator's own (Pocket ID, Authelia, Authentik, Keycloak…). */
export type OidcConfig = { issuer: string; clientId: string; clientSecret: string; name: string };

const OIDC_KEYS = ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"] as const;

/** All three keys or none. The issuer's keys decide who is who, so production reads them over https only. */
export function resolveOidc(s: AuthSource, nodeEnv: NodeEnv, errors: Set<string>): OidcConfig | null {
  const missing = OIDC_KEYS.filter((key) => s[key] === undefined);
  if (missing.length === OIDC_KEYS.length) return null;
  for (const key of missing) errors.add(key);
  const issuer = (s.OIDC_ISSUER ?? "").replace(/\/+$/, "");
  if (nodeEnv === "production" && issuer.startsWith("http://")) errors.add("OIDC_ISSUER");
  return { issuer, clientId: s.OIDC_CLIENT_ID ?? "", clientSecret: s.OIDC_CLIENT_SECRET ?? "", name: s.OIDC_NAME ?? "single sign-on" };
}

export function resolveSignupMode(raw: string | undefined, errors: Set<string>): SignupMode {
  const mode = parseSignupMode(raw);
  if (mode !== null) return mode;
  errors.add("SIGNUP_MODE");
  return { kind: "open" };
}
