import { defineConfig } from "vitest/config";
import { TEST_SECRET_ENV } from "./test/harness/test-env.ts";

export default defineConfig({
  test: {
    // Tests use a real Postgres; slow or busy machines (CI) need more than the default 5 s.
    testTimeout: 30_000,
    // Resets the test database's schemas and migrates to head once per run.
    globalSetup: ["./test/harness/global-setup.ts"],
    // Compiles test-only routes in (the prod bundle defines the same flag false).
    setupFiles: ["./test/harness/setup-flags.ts"],
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    // One fixed auth secret for every test process (see test/harness/test-env.ts).
    env: { ...TEST_SECRET_ENV },
  },
});
