import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SPEC_PATH = fileURLToPath(new URL("../apps/server/openapi.v1.json", import.meta.url));
const GENERATOR_BINS = ["openapi-generator-cli", "openapi-generator"] as const;

function hasOnPath(cmd: string): boolean {
  try {
    execFileSync("which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function findGenerator(): string | undefined {
  return GENERATOR_BINS.find(hasOnPath);
}

function main(): number {
  const generator = findGenerator();
  if (generator === undefined || !hasOnPath("java")) {
    process.stdout.write("skipped: no generator/JVM\n");
    return 0;
  }

  const outDir = mkdtempSync(join(tmpdir(), "tn-kotlin-gen-"));
  try {
    const result = spawnSync(
      generator,
      ["generate", "-g", "kotlin", "--library", "multiplatform", "--additional-properties", "dateLibrary=kotlinx-datetime", "-i", SPEC_PATH, "-o", outDir],
      { stdio: "inherit" },
    );
    return result.status ?? 1;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

process.exitCode = main();
