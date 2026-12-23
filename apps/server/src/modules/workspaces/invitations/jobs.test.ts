import { SendInviteEmailV1 } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FIXED_NOW } from "../../../../test/harness/clock.ts";
import { closeTestDb, getTestDb } from "../../../../test/harness/db.ts";
import { runQueuedJobs } from "../../../../test/harness/jobs.ts";
import { loadEnv } from "../../../env.ts";
import { newId } from "../../../ids.ts";
import { createPgBossJobs } from "../../../infra/jobs/pgboss.ts";
import type { Jobs } from "../../../infra/jobs/port.ts";
import { createMemoryMailer } from "../../../infra/mail/memory.ts";
import { createNoneMailer } from "../../../infra/mail/none.ts";
import type { Mailer } from "../../../infra/mail/port.ts";
import { seedUser } from "../../identity/test-helpers.ts";
import { getUsersByIds } from "../../identity/index.ts";
import { createTestWorkspaces, seedWorkspace, userCtx } from "../test-helpers.ts";
import { renderInviteEmail } from "./emails/invite-email.ts";
import { createInvitationService, createSendInviteEmailHandler } from "./public.ts";

const db = getTestDb();
const w = createTestWorkspaces(db);
const ENV = { inviteSecret: "test-secret-for-invite-jobs-012345", appUrl: "http://localhost:4346" };

describe("send-invite-email job", () => {
  let jobs: Jobs;
  let activeMailer: Mailer;
  let capturedLogs: Array<Record<string, unknown>> = [];

  const log = {
    info: (obj: Record<string, unknown>, msg?: string) => {
      capturedLogs.push({ level: "info", ...obj, msg });
    },
    warn: (obj: Record<string, unknown>, msg?: string) => {
      capturedLogs.push({ level: "warn", ...obj, msg });
    },
    error: (obj: Record<string, unknown>, msg?: string) => {
      capturedLogs.push({ level: "error", ...obj, msg });
    },
  };

  let service: ReturnType<typeof createInvitationService>;

  beforeAll(async () => {
    jobs = createPgBossJobs({
      pool: db.pool,
      connectionString: loadEnv().databaseUrl,
      schema: "pgboss",
      workers: false,
    });
    await jobs.start();
    service = createInvitationService({
      db,
      write: { ...w.write, jobs },
      jobs,
      env: ENV,
      identity: { getUsersByIds: (conn, ids) => getUsersByIds(conn, ids) },
      access: w.access,
      now: () => FIXED_NOW,
      newId,
      log,
    });
    await jobs.register({
      name: "send-invite-email",
      schema: SendInviteEmailV1,
      handler: (payload) =>
        createSendInviteEmailHandler({
          service,
          mailer: activeMailer,
          render: renderInviteEmail,
          log,
        })(payload),
    });
  });

  afterAll(async () => {
    await jobs.stop();
    await closeTestDb();
  });

  it("sends one email whose link accepts, skips revoked invites, and never leaks token on none/error mailers", async () => {
    const ws = await seedWorkspace(db);
    const invitee = await seedUser(db, {
      email: `invitee-${newId().slice(-10)}@example.test`,
      name: "Invitee",
      emailVerified: true,
    });
    const memoryMailer = createMemoryMailer({ now: () => FIXED_NOW });
    activeMailer = memoryMailer;
    capturedLogs = [];

    const created = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      email: invitee.email,
      role: "member",
      mode: "strict",
    });
    expect(created.emailSent).toBe(true);

    const ran = await runQueuedJobs(jobs, ["send-invite-email"]);
    expect(ran).toBe(1);
    const sent = memoryMailer.sent(invitee.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.tag).toBe("invite");
    expect(sent[0]?.text).toContain(created.link);

    const token = created.link.split("/invite/")[1] ?? "";
    const accepted = await service.accept(
      { actor: { kind: "user", userId: invitee.id }, accountIndex: 0, sessionId: "s", requestId: newId(), clientMutationId: newId(), now: FIXED_NOW },
      { token },
    );
    expect(accepted.workspaceId).toBe(ws.workspaceId);

    // Revoked before run -> no mail
    const inv2 = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      email: `revoked-${newId().slice(-10)}@example.test`,
      role: "member",
      mode: "any",
    });
    await service.revoke(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      invitationId: inv2.invitation.id,
    });
    const beforeCount = memoryMailer.sent().length;
    await runQueuedJobs(jobs, ["send-invite-email"]);
    expect(memoryMailer.sent()).toHaveLength(beforeCount);

    // None mailer -> no send and logs hold no token or /invite/
    capturedLogs = [];
    activeMailer = createNoneMailer(log);
    const inv3 = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      email: `none-${newId().slice(-10)}@example.test`,
      role: "member",
      mode: "any",
    });
    const token3 = inv3.link.split("/invite/")[1] ?? "";
    await runQueuedJobs(jobs, ["send-invite-email"]);
    const noneLogs = JSON.stringify(capturedLogs);
    expect(noneLogs).toContain(inv3.invitation.id);
    expect(noneLogs).not.toContain(token3);
    expect(noneLogs).not.toContain("/invite/");

    // Throwing mailer -> sanitized error and logs hold no token/link
    capturedLogs = [];
    activeMailer = {
      kind: "smtp",
      async send() {
        throw new Error(`SMTP failed for ${token3} /invite/${token3}`);
      },
    };
    const inv4 = await service.create(userCtx({ userId: ws.userId, workspaceId: ws.workspaceId }), {
      email: `fail-${newId().slice(-10)}@example.test`,
      role: "member",
      mode: "any",
    });
    const token4 = inv4.link.split("/invite/")[1] ?? "";
    const handler = createSendInviteEmailHandler({ service, mailer: activeMailer, render: renderInviteEmail, log });
    await expect(handler({ v: 1, invitationId: inv4.invitation.id })).rejects.toThrow(
      "invite email send failed",
    );
    const errLogs = JSON.stringify(capturedLogs);
    expect(errLogs).not.toContain(token4);
    expect(errLogs).not.toContain("/invite/");
    // Drain the queued job for inv4 so it doesn't linger
    activeMailer = memoryMailer;
    await runQueuedJobs(jobs, ["send-invite-email"]);
  });
});
