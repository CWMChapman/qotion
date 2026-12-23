import {
  PushSubscriptionId,
  type PushConfig,
  type PushStatusQuery,
  type PushStatusResponse,
  type PushSubscribeRequest,
  type PushSubscribeResponse,
  type PushUnsubscribeRequest,
  type PushUnsubscribeResponse,
  type UserId,
} from "@tn/core/contracts";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type pg from "pg";
import { runInTx } from "../../../db/tx.ts";
import { AppError } from "../../../errors.ts";
import { isAllowedPushEndpoint } from "../../../infra/push/allowlist.ts";
import type { Push } from "../../../infra/push/port.ts";
import { selfOp, type SelfOp } from "../../workspaces/index.ts";
import { deleteBySession, deleteForUser, hasUserSubscription, upsertSubscription } from "./repo.ts";

export interface PushSubscriptionsServiceDeps {
  pool: pg.Pool;
  orm: NodePgDatabase;
  push: Pick<Push, "enabled" | "vapidPublicKey">;
  newId: () => string;
}

export interface PushSubscriptionsService {
  getConfig: SelfOp<void, PushConfig>;
  getStatus: SelfOp<PushStatusQuery, PushStatusResponse>;
  subscribe: SelfOp<PushSubscribeRequest, PushSubscribeResponse>;
  unsubscribe: SelfOp<PushUnsubscribeRequest, PushUnsubscribeResponse>;
}

export interface SessionRevokedHandlerDeps {
  orm: NodePgDatabase;
}

/** Personal Web Push subscription service (`selfOp`, no `withWrite`). */
export function createPushSubscriptionsService(
  deps: PushSubscriptionsServiceDeps,
): PushSubscriptionsService {
  return {
    getConfig: selfOp<void, PushConfig>(async () => ({
      enabled: deps.push.enabled,
      vapidPublicKey: deps.push.vapidPublicKey,
    })),

    getStatus: selfOp<PushStatusQuery, PushStatusResponse>(async (ctx, input) => ({
      subscribed: await hasUserSubscription(deps.orm, {
        userId: ctx.actor.userId,
        endpoint: input.endpoint,
      }),
    })),

    subscribe: selfOp<PushSubscribeRequest, PushSubscribeResponse>(async (ctx, input) => {
      if (!isAllowedPushEndpoint(input.endpoint)) {
        throw new AppError("PUSH_ENDPOINT_NOT_ALLOWED", "Push endpoint is not allowlisted");
      }
      const sessionId = ctx.sessionId;
      if (sessionId === null) {
        throw new AppError("UNAUTHENTICATED", "Session required");
      }
      const id = await runInTx(deps.pool, (tx) =>
        upsertSubscription(tx.orm, {
          id: PushSubscriptionId.parse(deps.newId()),
          userId: ctx.actor.userId,
          sessionId,
          endpoint: input.endpoint,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
          label: input.label ?? null,
          now: ctx.now,
        }),
      );
      return { id };
    }),

    unsubscribe: selfOp<PushUnsubscribeRequest, PushUnsubscribeResponse>(async (ctx, input) =>
      runInTx(deps.pool, (tx) =>
        deleteForUser(tx.orm, {
          userId: ctx.actor.userId,
          endpoint: input.endpoint,
        }),
      ),
    ),
  };
}

/** Deletes push subscriptions for the revoked session only (multi-session safe). */
export function createSessionRevokedHandler(
  deps: SessionRevokedHandlerDeps,
): (event: { userId?: UserId; sessionId: string }) => Promise<void> {
  return async ({ sessionId }) => {
    await deleteBySession(deps.orm, sessionId);
  };
}
