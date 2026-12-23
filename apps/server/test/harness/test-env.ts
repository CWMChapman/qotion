/**
 * The auth secrets every server test process runs under. The `jwks` signing keys are encrypted with
 * BETTER_AUTH_SECRET and every test file shares one database, so all test code must agree on one value: a
 * per-file or per-process secret would make one file unable to decrypt the keys another file wrote.
 *
 * Wired in by `vitest.config.ts` (`test.env`, so `loadEnv()` reads them), by `buildTestApp` (its env is built
 * from an explicit object), and by any test that builds `createAuth` directly.
 */
export const TEST_SECRET_ENV = {
  BETTER_AUTH_SECRET: "m6-security-tests-auth-secret-0123456789",
  INVITE_SECRET: "m6-security-tests-invite-secret-012345678",
} as const;
