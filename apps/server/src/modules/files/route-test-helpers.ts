import { Writable } from "node:stream";
import type { UserId } from "@tn/core/contracts";
import { createFakeAuth, type FakeAuth } from "../../../test/harness/fake-auth.ts";
import { ctxPlugin } from "../../http/ctx.ts";
import { buildBase } from "../../http/base.ts";
import { loggerOptions } from "../../http/logging.ts";
import { rateLimitPlugin } from "../../http/rate-limit.ts";
import { securityPlugin } from "../../http/security.ts";
import { newId } from "../../ids.ts";
import { seedUser } from "../identity/test-helpers.ts";
import type { Db } from "../../db/client.ts";
import { filesRoutes } from "./routes.ts";
import { MAX_BYTES, type TestFiles } from "./test-helpers.ts";

export const APP_ORIGIN = "http://files.test";

// Not imported from fastify: the vendor stays out of non-test, non-routes files (dependency-cruiser).
type AppInstance = Awaited<ReturnType<typeof buildBase>>;

export type FilesApp = {
  app: AppInstance;
  auth: FakeAuth;
  /** Every log line the app wrote, as text. */
  logLines: string[];
  /** A user signed in on a device of their own: headers for a pinned (session) request. */
  signedIn(db: Db, tag: string): Promise<{ userId: UserId; cookie: string; headers: Record<string, string> }>;
  /** Registers an existing user on a device. */
  deviceFor(userId: UserId, name: string): { cookie: string; headers: Record<string, string> };
};

const sessionHeaders = (userId: UserId, cookie: string): Record<string, string> => ({
  cookie: `tn-fake=${cookie}`,
  "x-tn-account": "0",
  "x-tn-user": userId,
  origin: APP_ORIGIN,
});

/**
 * Test-only: the files routes behind the real rate-limit, security and ctx plugins, with the app's own log
 * serializers writing into `logLines` so a test can prove a secret never reached the log.
 */
export async function buildFilesApp(t: TestFiles, opts: { filesMaxBytes?: number } = {}): Promise<FilesApp> {
  const auth = createFakeAuth();
  const logLines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, done) {
      logLines.push(chunk.toString());
      done();
    },
  });
  const logger = { ...loggerOptions({ logLevel: "info" }), stream };
  const base = await buildBase({ logger, apiDocs: false });
  const app = await attachFilesApp(base, { auth, t, filesMaxBytes: opts.filesMaxBytes ?? MAX_BYTES });
  const deviceFor = (userId: UserId, name: string) => {
    const cookie = `${name}-${userId}`;
    return { cookie, headers: sessionHeaders(userId, cookie) };
  };
  return {
    app,
    auth,
    logLines,
    deviceFor,
    async signedIn(db, tag) {
      const user = await seedUser(db, { email: `${tag}-${newId().slice(-12)}@example.test`, name: tag });
      const device = deviceFor(user.id, tag);
      auth.addDevice(device.cookie, [user]);
      return { userId: user.id, ...device };
    },
  };
}

async function attachFilesApp(
  base: AppInstance,
  o: { auth: FakeAuth; t: TestFiles; filesMaxBytes: number },
): Promise<AppInstance> {
  await base.register(async (scope) => {
    await scope.register(rateLimitPlugin, { clock: { now: () => o.t.clock.now } });
    await scope.register(securityPlugin, { appOrigin: APP_ORIGIN, webMode: "off", nodeEnv: "test", scriptHashes: [], hmr: null });
    await scope.register(ctxPlugin, { auth: o.auth, newId, clock: { now: () => o.t.clock.now } });
    await scope.register(filesRoutes, { files: o.t.service, access: o.t.access, filesMaxBytes: o.filesMaxBytes });
  });
  await base.ready();
  return base;
}
