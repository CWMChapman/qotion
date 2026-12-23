import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { DEFAULT_MIGRATIONS_FOLDER } from "./migrate.ts";
import { migrationsCurrent } from "./migration-status.ts";

const tempDirs: string[] = [];

afterAll(async () => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
  await closeTestDb();
});

describe("migrationsCurrent", () => {
  it("returns true for the harness DB at head", async () => {
    await expect(migrationsCurrent(getTestDb().pool)).resolves.toBe(true);
  });

  it("returns false when a temp migrations folder has one extra journal entry", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-mig-status-"));
    tempDirs.push(tempDir);
    fs.cpSync(DEFAULT_MIGRATIONS_FOLDER, tempDir, { recursive: true });

    const journalPath = path.join(tempDir, "meta", "_journal.json");
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      version: string;
      dialect: string;
      entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>;
    };
    const last = journal.entries[journal.entries.length - 1];
    const nextIdx = (last?.idx ?? -1) + 1;
    const nextWhen = (last?.when ?? 1796794354328) + 1000;
    const nextTag = "0099_extra_check";
    journal.entries.push({
      idx: nextIdx,
      version: "7",
      when: nextWhen,
      tag: nextTag,
      breakpoints: true,
    });
    fs.writeFileSync(journalPath, JSON.stringify(journal));
    fs.writeFileSync(path.join(tempDir, `${nextTag}.sql`), "SELECT 1;\n");

    await expect(migrationsCurrent(getTestDb().pool, tempDir)).resolves.toBe(false);
  });

  it("reads the migration journal from disk once per folder", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tn-mig-once-"));
    fs.cpSync(DEFAULT_MIGRATIONS_FOLDER, tempDir, { recursive: true });
    const first = await migrationsCurrent(getTestDb().pool, tempDir);
    fs.rmSync(tempDir, { recursive: true, force: true });
    // The folder is gone; a second call can only succeed from the cached journal.
    await expect(migrationsCurrent(getTestDb().pool, tempDir)).resolves.toBe(first);
  });
});
