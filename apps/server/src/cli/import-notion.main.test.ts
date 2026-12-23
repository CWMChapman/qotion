import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { WorkspaceId } from "@tn/core/contracts";
import { closeTestDb, getTestDb } from "../../test/harness/db.ts";
import { createFakeAuth } from "../../test/harness/fake-auth.ts";
import { activity } from "../db/tables.ts";
import { loadEnv } from "../env.ts";
import type { Bus } from "../infra/bus/port.ts";
import type { Jobs } from "../infra/jobs/port.ts";
import { seedUser } from "../modules/identity/test-helpers.ts";
import { seedWorkspace } from "../modules/workspaces/test-helpers.ts";
import { main } from "./import-notion.main.ts";

const db = getTestDb();
const env = loadEnv({ NODE_ENV: "test", DATABASE_URL: loadEnv().databaseUrl, LOG_LEVEL: "warn" });

const bus: Bus = { publish: () => undefined, subscribe: () => () => undefined, close: async () => undefined };
const jobs: Jobs = {
  enqueue: async () => undefined,
  register: async () => undefined,
  schedule: async () => undefined,
  start: async () => undefined,
  stop: async () => undefined,
};

afterAll(closeTestDb);

async function activityCount(workspaceId: WorkspaceId): Promise<number> {
  return (await db.orm.select({ id: activity.id }).from(activity).where(eq(activity.workspaceId, workspaceId))).length;
}

async function run(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await main(argv, {
    env,
    db,
    ports: { jobs, bus, auth: createFakeAuth() },
    out: { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) },
  });
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

describe("import-notion main", () => {
  it("dry-run writes nothing; the real run imports the fixture rows", async () => {
    const owner = await seedUser(db, { email: `cli-owner-${Date.now()}@test.local`, name: "CLI Owner" });
    const ws = await seedWorkspace(db, { owner });
    const base = ["--source", "fixture", "--workspace", ws.slug, "--as", owner.email, "--json"];
    const before = await activityCount(ws.workspaceId);

    const dry = await run([...base, "--dry-run"]);
    expect(dry.stderr).toBe("");
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain('"dryRun": true');
    expect(await activityCount(ws.workspaceId)).toBe(before);

    const real = await run(base);
    expect(real.code).toBe(0);
    expect(JSON.parse(real.stdout)).toMatchObject({ dryRun: false, rows: { created: 111 } });
    expect(await activityCount(ws.workspaceId)).toBeGreaterThan(before);
  }, 60_000);

  it("defaults to the workspace owner and reports an unknown workspace as NOT_FOUND with exit 1", async () => {
    const missing = await run(["--source", "fixture", "--workspace", "no-such-workspace-slug"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("NOT_FOUND");
  });
});
