import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadRepoDotEnv } from "./dev-env.ts";

// Tests observe the real process environment; the only reader outside env.ts is this helper.
// eslint-disable-next-line no-restricted-syntax -- the loader writes process.env; the test must read it back
const hostEnv = (): Record<string, string | undefined> => process.env;

const LOADED = "TN_DEV_ENV_TEST_LOADED";
const PRESET = "TN_DEV_ENV_TEST_PRESET";
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "tn-dev-env-"));
});

afterEach(() => {
  delete hostEnv()[LOADED];
  delete hostEnv()[PRESET];
  rmSync(dir, { recursive: true, force: true });
});

describe("loadRepoDotEnv", () => {
  it("loads keys from the given file into the environment", () => {
    const file = path.join(dir, ".env");
    writeFileSync(file, `${LOADED}=from-file\n`);
    loadRepoDotEnv(file);
    expect(hostEnv()[LOADED]).toBe("from-file");
  });

  it("does not override variables that are already set", () => {
    const file = path.join(dir, ".env");
    writeFileSync(file, `${PRESET}=from-file\n`);
    hostEnv()[PRESET] = "from-shell";
    loadRepoDotEnv(file);
    expect(hostEnv()[PRESET]).toBe("from-shell");
  });

  it("is a no-op when the file is missing", () => {
    expect(() => loadRepoDotEnv(path.join(dir, "missing.env"))).not.toThrow();
    expect(hostEnv()[LOADED]).toBeUndefined();
  });
});
