import type { UserId } from "@tn/core/contracts";
import type { ActorCtx } from "../db/ctx.ts";
import { AppError } from "../errors.ts";

export type RateLimitConfig = {
  bucket: string;
  max: number;
  windowMs: number;
  /** `session` = the first device session id (a `device` / `signedUpload` route), else the client address. */
  keyBy: "user" | "ip" | "workspace" | "session";
};

/** Every account signed in on the device, oldest sign-in first (`device` and `signedUpload` routes; no account pin). */
export interface AnySessionCtx {
  users: Array<{ userId: UserId; sessionId: string }>;
  requestId: string;
  now: Date;
}

declare module "fastify" {
  interface FastifyRequest {
    actorCtx?: ActorCtx;
    anySessionCtx?: AnySessionCtx;
  }
  interface FastifyContextConfig {
    rateLimit?: RateLimitConfig;
  }
}

/** The pinned account's context; throws ACCOUNT_REQUIRED when `ctxPlugin` did not set one. */
export function requireActor(req: { actorCtx?: ActorCtx }): ActorCtx {
  if (req.actorCtx === undefined) throw new AppError("ACCOUNT_REQUIRED");
  return req.actorCtx;
}

/** The device's signed-in accounts; throws UNAUTHENTICATED when the route is not `device` / `signedUpload`. */
export function requireAnySessionCtx(req: { anySessionCtx?: AnySessionCtx }): AnySessionCtx {
  if (req.anySessionCtx === undefined) throw new AppError("UNAUTHENTICATED");
  return req.anySessionCtx;
}
