import { defineConfig, devices } from "@playwright/test";

// No webServer: smoke runs against an already-running slot server (BASE_URL); never starts or kills one.
export default defineConfig({
  testDir: "e2e",
  outputDir: process.env.PW_OUTPUT ?? "test-results",
  forbidOnly: true,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:4319/",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
