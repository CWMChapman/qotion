import { afterEach, describe, expect, it, vi } from "vitest";
import { EnvError, loadEnv, type Env } from "./env.ts";

const DB = "postgres://user:s3cret-value@127.0.0.1:5432/tn_x";
const SECRET_A = "a".repeat(32);
const SECRET_B = "b".repeat(32);
const PROD_BASE = {
  DATABASE_URL: DB,
  NODE_ENV: "production",
  APP_URL: "https://app.example.com",
  BETTER_AUTH_SECRET: SECRET_A,
  INVITE_SECRET: SECRET_B,
};

afterEach(() => {
  delete globalThis.__TN_BUNDLED__;
  vi.restoreAllMocks();
});

describe("loadEnv", () => {
  it.each<[string, Record<string, string | undefined>, Partial<Env>]>([
    [
      "defaults",
      { DATABASE_URL: DB },
      {
        nodeEnv: "development",
        host: "127.0.0.1",
        port: 4319,
        appUrl: "http://localhost:4319",
        dbPoolSize: 10,
        logLevel: "info",
        webMode: "dev",
        apiDocs: true,
        databaseUrl: DB,
        google: null,
        signupMode: { kind: "open" },
        testAuth: { enabled: false },
        mailer: { kind: "none", smtpUrl: undefined, from: "Qotion <noreply@example.invalid>" },
        push: { kind: "none" },
        bus: "inprocess",
        trustProxy: ["127.0.0.1", "::1"],
        webDistDir: null,
        version: "0.0.0-dev",
      },
    ],
    ["APP_URL follows PORT", { DATABASE_URL: DB, PORT: "4324" }, { port: 4324, appUrl: "http://localhost:4324" }],
    ["empty value = unset", { DATABASE_URL: DB, PORT: "", HOST: "" }, { port: 4319, host: "127.0.0.1" }],
    ["postgresql:// scheme", { DATABASE_URL: "postgresql://u@h/tn_x" }, { databaseUrl: "postgresql://u@h/tn_x" }],
    ["production → prod web, no docs", PROD_BASE, { webMode: "prod", apiDocs: false, mailer: { kind: "none", smtpUrl: undefined, from: "Qotion <noreply@example.invalid>" } }],
    ["API_DOCS=on in production", { ...PROD_BASE, API_DOCS: "on" }, { apiDocs: true }],
    ["API_DOCS=off in development", { DATABASE_URL: DB, API_DOCS: "off" }, { apiDocs: false }],
    ["WEB_MODE override", { ...PROD_BASE, WEB_MODE: "off" }, { webMode: "off" }],
    ["TEST_AUTH=1 in development", { DATABASE_URL: DB, TEST_AUTH: "1" }, { testAuth: { enabled: true } }],
    ["TEST_AUTH unset in test", { DATABASE_URL: DB, NODE_ENV: "test" }, { testAuth: { enabled: false }, mailer: { kind: "memory", smtpUrl: undefined, from: "Qotion <noreply@example.invalid>" }, push: { kind: "memory" } }],
    ["PUSH defaults to webpush when all VAPID vars set", { DATABASE_URL: DB, VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:admin@example.com" }, { push: { kind: "webpush", publicKey: "pub", privateKey: "priv", subject: "mailto:admin@example.com" } }],
    ["TEST_AUTH unset in production", PROD_BASE, { testAuth: { enabled: false } }],
    ["SIGNUP_MODE=domain lowercased", { DATABASE_URL: DB, SIGNUP_MODE: "domain:A.com,b.com" }, { signupMode: { kind: "domains", domains: ["a.com", "b.com"] } }],
    ["SIGNUP_MODE=invite-only", { DATABASE_URL: DB, SIGNUP_MODE: "invite-only" }, { signupMode: { kind: "invite-only" } }],
    ["MAILER defaults to smtp when SMTP_URL set", { DATABASE_URL: DB, SMTP_URL: "smtp://127.0.0.1:1025" }, { mailer: { kind: "smtp", smtpUrl: "smtp://127.0.0.1:1025", from: "Qotion <noreply@example.invalid>" } }],
    ["TRUST_PROXY CIDR", { DATABASE_URL: DB, TRUST_PROXY: "172.31.250.1, 10.0.0.0/8" }, { trustProxy: ["172.31.250.1", "10.0.0.0/8"] }],
    ["TN_VERSION and WEB_DIST_DIR", { DATABASE_URL: DB, TN_VERSION: "1.2.3", WEB_DIST_DIR: "/srv/web" }, { version: "1.2.3", webDistDir: "/srv/web" }],
    ["files and realtime defaults", { DATABASE_URL: DB }, { filesMaxBytes: 52_428_800, realtimeMaxSocketsPerUser: 20, storage: { kind: "local", root: "./data/files" } }],
    ["STORAGE=local:<path>", { DATABASE_URL: DB, STORAGE: "local:/var/qotion/files", FILES_MAX_BYTES: "1024", REALTIME_MAX_SOCKETS_PER_USER: "5" }, { storage: { kind: "local", root: "/var/qotion/files" }, filesMaxBytes: 1024, realtimeMaxSocketsPerUser: 5 }],
    [
      "STORAGE=s3 with every key",
      { DATABASE_URL: DB, STORAGE: "s3", S3_BUCKET: "qotion", S3_REGION: "eu-west-1", S3_ACCESS_KEY_ID: "akid", S3_SECRET_ACCESS_KEY: "sak", S3_ENDPOINT: "https://s3.example.com" },
      { storage: { kind: "s3", bucket: "qotion", region: "eu-west-1", endpoint: "https://s3.example.com", accessKeyId: "akid", secretAccessKey: "sak" } },
    ],
    ["STORAGE=s3 without endpoint", { DATABASE_URL: DB, STORAGE: "s3", S3_BUCKET: "qotion", S3_REGION: "eu-west-1", S3_ACCESS_KEY_ID: "akid", S3_SECRET_ACCESS_KEY: "sak" }, { storage: { kind: "s3", bucket: "qotion", region: "eu-west-1", endpoint: null, accessKeyId: "akid", secretAccessKey: "sak" } }],
  ])("%s", (_name, source, expected) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(loadEnv(source)).toMatchObject(expected);
  });

  it("NODE_ENV=test with unset secrets generates random per-process secrets without warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const a = loadEnv({ DATABASE_URL: DB, NODE_ENV: "test" });
    const b = loadEnv({ DATABASE_URL: DB, NODE_ENV: "test" });
    expect(a.betterAuthSecret.length).toBeGreaterThanOrEqual(32);
    expect(a.inviteSecret.length).toBeGreaterThanOrEqual(32);
    expect(a.betterAuthSecret).not.toBe(b.betterAuthSecret);
    expect(warn).not.toHaveBeenCalled();
  });

  it("development with unset secrets generates random secrets and warns without logging values", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const env = loadEnv({ DATABASE_URL: DB, NODE_ENV: "development" });
    expect(env.betterAuthSecret.length).toBeGreaterThanOrEqual(32);
    expect(warn).toHaveBeenCalled();
    for (const call of warn.mock.calls) {
      expect(call.join(" ")).not.toContain(env.betterAuthSecret);
      expect(call.join(" ")).not.toContain(env.inviteSecret);
    }
  });

  it("NODE_ENV unset with __TN_BUNDLED__=true defaults to production and refuses weak secret", () => {
    globalThis.__TN_BUNDLED__ = true;
    expect(() =>
      loadEnv({
        DATABASE_URL: DB,
        APP_URL: "https://app.example.com",
        BETTER_AUTH_SECRET: "short",
        INVITE_SECRET: SECRET_B,
      }),
    ).toThrow(EnvError);
  });

  it.each<[string, Record<string, string | undefined>, string[]]>([
    ["PORT=abc", { DATABASE_URL: DB, PORT: "abc" }, ["PORT"]],
    ["PORT out of range", { DATABASE_URL: DB, PORT: "70000" }, ["PORT"]],
    ["missing DATABASE_URL", {}, ["DATABASE_URL"]],
    ["non-postgres DATABASE_URL", { DATABASE_URL: "mysql://u:s3cret-value@h/db" }, ["DATABASE_URL"]],
    ["bad enums", { DATABASE_URL: DB, NODE_ENV: "bogus-env", WEB_MODE: "bogus-web", API_DOCS: "bogus-docs" }, ["NODE_ENV", "WEB_MODE", "API_DOCS"]],
    ["bad pool size", { DATABASE_URL: DB, DB_POOL_SIZE: "2" }, ["DB_POOL_SIZE"]],
    ["production missing secrets", { DATABASE_URL: DB, NODE_ENV: "production", APP_URL: "https://app.example.com" }, ["BETTER_AUTH_SECRET", "INVITE_SECRET"]],
    ["production short secret", { ...PROD_BASE, BETTER_AUTH_SECRET: "too-short-secret" }, ["BETTER_AUTH_SECRET"]],
    ["production change-me secret", { ...PROD_BASE, INVITE_SECRET: "please-change-me-00000000000000000000" }, ["INVITE_SECRET"]],
    ["development change-me secret", { DATABASE_URL: DB, BETTER_AUTH_SECRET: "change-me-please" }, ["BETTER_AUTH_SECRET"]],
    ["production non-https APP_URL", { ...PROD_BASE, APP_URL: "http://app.example.com" }, ["APP_URL"]],
    ["production http look-alike of localhost", { ...PROD_BASE, APP_URL: "http://localhost.example.com", LOCAL_RELEASE: "1" }, ["APP_URL"]],
    ["production http localhost without LOCAL_RELEASE", { ...PROD_BASE, APP_URL: undefined, HOST: "0.0.0.0" }, ["APP_URL"]],
    ["production MAILER=memory", { ...PROD_BASE, MAILER: "memory" }, ["MAILER"]],
    ["production PUSH=memory", { ...PROD_BASE, PUSH: "memory" }, ["PUSH"]],
    ["PUSH=webpush without keys", { DATABASE_URL: DB, PUSH: "webpush" }, ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]],
    ["PUSH=webpush with invalid VAPID_SUBJECT", { DATABASE_URL: DB, PUSH: "webpush", VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "http://app.example.com" }, ["VAPID_SUBJECT"]],
    ["development exposed HOST=0.0.0.0", { DATABASE_URL: DB, NODE_ENV: "development", HOST: "0.0.0.0" }, ["NODE_ENV"]],
    ["development exposed APP_URL", { DATABASE_URL: DB, NODE_ENV: "development", APP_URL: "http://example.com" }, ["NODE_ENV"]],
    ["TEST_AUTH=1 in production", { ...PROD_BASE, TEST_AUTH: "1" }, ["TEST_AUTH"]],
    ["TEST_AUTH=1 in development with non-loopback HOST", { DATABASE_URL: DB, NODE_ENV: "development", HOST: "0.0.0.0", TEST_AUTH: "1" }, ["NODE_ENV", "TEST_AUTH"]],
    ["TEST_AUTH=1 in development with non-local APP_URL", { DATABASE_URL: DB, NODE_ENV: "development", APP_URL: "http://example.com", TEST_AUTH: "1" }, ["NODE_ENV", "TEST_AUTH"]],
    ["production WEB_MODE=dev", { ...PROD_BASE, WEB_MODE: "dev" }, ["WEB_MODE"]],
    ["production with one value for both secrets", { ...PROD_BASE, INVITE_SECRET: SECRET_A }, ["INVITE_SECRET"]],
    ["TRUST_PROXY=*", { DATABASE_URL: DB, TRUST_PROXY: "*" }, ["TRUST_PROXY"]],
    ["TRUST_PROXY=0.0.0.0/0", { DATABASE_URL: DB, TRUST_PROXY: "0.0.0.0/0" }, ["TRUST_PROXY"]],
    ["TRUST_PROXY=::/0", { DATABASE_URL: DB, TRUST_PROXY: "::/0" }, ["TRUST_PROXY"]],
    ["SIGNUP_MODE empty domain entry", { DATABASE_URL: DB, SIGNUP_MODE: "domain:A.com,,b.com" }, ["SIGNUP_MODE"]],
    ["MAILER=smtp without SMTP_URL", { DATABASE_URL: DB, MAILER: "smtp" }, ["SMTP_URL"]],
    ["STORAGE=s3 without bucket", { DATABASE_URL: DB, STORAGE: "s3", S3_REGION: "eu-west-1", S3_ACCESS_KEY_ID: "akid", S3_SECRET_ACCESS_KEY: "sak" }, ["S3_BUCKET"]],
    ["STORAGE=s3 with nothing else", { DATABASE_URL: DB, STORAGE: "s3" }, ["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]],
    ["unknown STORAGE", { DATABASE_URL: DB, STORAGE: "gcs" }, ["STORAGE"]],
    ["STORAGE=local: with no path", { DATABASE_URL: DB, STORAGE: "local:" }, ["STORAGE"]],
    ["FILES_MAX_BYTES=0", { DATABASE_URL: DB, FILES_MAX_BYTES: "0" }, ["FILES_MAX_BYTES"]],
    ["REALTIME_MAX_SOCKETS_PER_USER=abc", { DATABASE_URL: DB, REALTIME_MAX_SOCKETS_PER_USER: "abc" }, ["REALTIME_MAX_SOCKETS_PER_USER"]],
    ["partial OIDC config", { DATABASE_URL: DB, OIDC_ISSUER: "https://id.example.test" }, ["OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"]],
    ["production OIDC issuer over http", { ...PROD_BASE, OIDC_ISSUER: "http://id.example.test", OIDC_CLIENT_ID: "cid", OIDC_CLIENT_SECRET: "s3cret-value" }, ["OIDC_ISSUER"]],
    ["partial Google config", { DATABASE_URL: DB, GOOGLE_CLIENT_ID: "gid" }, ["GOOGLE_CLIENT_SECRET"]],
  ])("%s → EnvError naming the keys only", (_name, source, keys) => {
    let caught: unknown;
    try {
      loadEnv(source);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(EnvError);
    const err = caught as EnvError;
    expect([...err.keys].sort()).toEqual([...keys].sort());
    for (const key of keys) expect(err.message).toContain(key);
    for (const value of Object.values(source)) {
      if (value && !keys.includes(value)) expect(err.message).not.toContain(value);
    }
    expect(err.message).not.toContain("s3cret-value");
  });
});
