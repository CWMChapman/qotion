import { loadRepoDotEnv } from "./dev-env.ts";

declare global {
  var __TN_TEST_ROUTES__: boolean | undefined;
}

// Dev entry enables test-only routes when TEST_AUTH=1.
globalThis.__TN_TEST_ROUTES__ = true;
// Repo-root .env feeds the dev server (real env vars still win). Must run before main.ts reads env.
loadRepoDotEnv();
await import("./main.ts");
