import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Dev entry only (dev.ts). Loads the repo-root .env into process.env; variables already set win
// (process.loadEnvFile never overrides). A missing file is a no-op. Values are never logged.
export function loadRepoDotEnv(
  envFile: string = fileURLToPath(new URL("../../../.env", import.meta.url)),
): void {
  if (!existsSync(envFile)) return;
  process.loadEnvFile(envFile);
}
