import {
  PushConfig,
  PushStatusQuery,
  PushStatusResponse,
  PushSubscribeRequest,
  PushSubscribeResponse,
  PushUnsubscribeRequest,
  PushUnsubscribeResponse,
} from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { requireActor, type RateLimitConfig } from "../../../http/request-ctx.ts";
import { routeSchema } from "../../../http/route-doc.ts";
import type { PushSubscriptionsService } from "./service.ts";

export const PUSH_SUBSCRIBE_RATE_LIMIT: RateLimitConfig = {
  bucket: "push-subscribe",
  max: 10,
  windowMs: 60_000,
  keyBy: "user",
};

export interface PushSubscriptionsPluginOptions {
  service: PushSubscriptionsService;
}

const EXAMPLE_SUBSCRIPTION_ID = "01950000-0000-7000-8000-000000000d01";
const EXAMPLE_VAPID_KEY =
  "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

const getConfigDoc = routeSchema({
  operationId: "getPushConfig",
  summary: "Get Web Push configuration",
  description: "Returns whether Web Push is enabled on this server and the VAPID public key for subscribing.",
  tags: ["notifications"],
  auth: "session",
  response: {
    status: 200,
    schema: PushConfig,
    description: "Current Web Push configuration",
    example: { enabled: true, vapidPublicKey: EXAMPLE_VAPID_KEY },
  },
  errors: ["FORBIDDEN"],
});

const subscribeDoc = routeSchema({
  operationId: "subscribePush",
  summary: "Register a Web Push subscription",
  description:
    "Registers or updates a Web Push subscription for the caller's current session (enforcing 2 per session and 20 per user).",
  tags: ["notifications"],
  auth: "session",
  method: "POST",
  body: PushSubscribeRequest,
  response: {
    status: 201,
    schema: PushSubscribeResponse,
    description: "Registered push subscription id",
    example: { id: EXAMPLE_SUBSCRIPTION_ID },
  },
  errors: ["PUSH_ENDPOINT_NOT_ALLOWED", "FORBIDDEN"],
});

const unsubscribeDoc = routeSchema({
  operationId: "unsubscribePush",
  summary: "Remove a Web Push subscription",
  description:
    "Removes the caller's Web Push subscription for an endpoint and returns how many other users still use it.",
  tags: ["notifications"],
  auth: "session",
  method: "DELETE",
  body: PushUnsubscribeRequest,
  response: {
    status: 200,
    schema: PushUnsubscribeResponse,
    description: "Remaining subscriptions on the endpoint",
    example: { remaining: 0 },
  },
  errors: ["FORBIDDEN"],
});

const getStatusDoc = routeSchema({
  operationId: "getPushSubscriptionStatus",
  summary: "Check Web Push subscription status",
  description: "Returns whether the caller's account has a stored push subscription for the given endpoint.",
  tags: ["notifications"],
  auth: "session",
  querystring: PushStatusQuery,
  response: {
    status: 200,
    schema: PushStatusResponse,
    description: "Whether the caller is subscribed on this endpoint",
    example: { subscribed: true },
  },
  errors: ["FORBIDDEN"],
});

/** Web Push configuration and subscription routes (`/api/v1/notifications/push/*`). */
export const pushSubscriptionsPlugin: FastifyPluginAsync<PushSubscriptionsPluginOptions> = async (
  app,
  opts,
) => {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/api/v1/notifications/push/config",
    { schema: getConfigDoc },
    async (req) => opts.service.getConfig(requireActor(req), undefined),
  );

  typed.get(
    "/api/v1/notifications/push/subscriptions/status",
    { schema: getStatusDoc },
    async (req) => opts.service.getStatus(requireActor(req), req.query),
  );

  typed.post(
    "/api/v1/notifications/push/subscriptions",
    { schema: subscribeDoc, config: { rateLimit: PUSH_SUBSCRIBE_RATE_LIMIT } },
    async (req, reply) => {
      const result = await opts.service.subscribe(requireActor(req), req.body);
      return reply.code(201).send(result);
    },
  );

  typed.delete(
    "/api/v1/notifications/push/subscriptions",
    { schema: unsubscribeDoc, config: { rateLimit: PUSH_SUBSCRIBE_RATE_LIMIT } },
    async (req) => opts.service.unsubscribe(requireActor(req), req.body),
  );
};
