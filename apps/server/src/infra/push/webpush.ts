import * as webpush from "web-push";
import { isAllowedPushEndpoint } from "./allowlist.ts";
import type { Push, PushResult, PushTarget } from "./port.ts";

const PUSH_TTL_SECONDS = 86_400;
const PUSH_TIMEOUT_MS = 10_000;

/** Structural subset of a pino logger. */
export interface PushLogger {
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

export interface WebPushOptions {
  publicKey: string;
  privateKey: string;
  subject: string;
  sendNotification?: typeof webpush.sendNotification;
  log?: PushLogger;
}

function endpointHost(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return "invalid";
  }
}

function statusFromError(err: unknown): number | null {
  if (typeof err === "object" && err !== null) {
    const desc = Object.getOwnPropertyDescriptor(err, "statusCode");
    if (typeof desc?.value === "number") return desc.value;
  }
  return null;
}

/** `PUSH=webpush`: sends encrypted Web Push notifications via `web-push` to allowlisted endpoints only. */
export function createWebPush(opts: WebPushOptions): Push {
  const sendNotification = opts.sendNotification ?? webpush.sendNotification;
  const vapidDetails = {
    subject: opts.subject,
    publicKey: opts.publicKey,
    privateKey: opts.privateKey,
  };

  return {
    enabled: true,
    vapidPublicKey: opts.publicKey,
    async send(target: PushTarget, message): Promise<PushResult> {
      const host = endpointHost(target.endpoint);
      if (!isAllowedPushEndpoint(target.endpoint)) {
        opts.log?.warn({ userId: target.userId, endpointHost: host }, "push endpoint rejected by allowlist");
        return { ok: false, gone: true, status: null };
      }
      try {
        const res = await sendNotification(
          {
            endpoint: target.endpoint,
            keys: { p256dh: target.keys.p256dh, auth: target.keys.auth },
          },
          JSON.stringify(message),
          { TTL: PUSH_TTL_SECONDS, timeout: PUSH_TIMEOUT_MS, vapidDetails },
        );
        return { ok: true, gone: false, status: res.statusCode };
      } catch (err) {
        const status = statusFromError(err);
        const gone = status === 404 || status === 410;
        opts.log?.warn({ userId: target.userId, endpointHost: host, status, gone }, "web push send failed");
        return { ok: false, gone, status };
      }
    },
  };
}
