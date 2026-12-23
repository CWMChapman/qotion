import {
  ApiError,
  ERROR_STATUS,
  Instant,
  MailItem,
  PushMessage,
  TestOutboxQuery,
  UserId,
} from "@tn/core/contracts";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { isTailnetAppUrl } from "../../env-exposure.ts";
import type { Auth } from "../../infra/auth/port.ts";
import type { MemoryMailer } from "../../infra/mail/port.ts";
import type { MemoryPush } from "../../infra/push/port.ts";
import { routeSchema } from "../route-doc.ts";
import { TEST_ROUTES_MARKER } from "./marker.ts";

export interface OutboxRoutesOptions {
  mailer: MemoryMailer;
  push?: MemoryPush;
  appUrl: string;
  auth: Pick<Auth, "listAccounts">;
  hasPendingInvite: (email: string) => Promise<boolean>;
}

export const OutboxPushRecord = z
  .object({
    userId: UserId,
    endpoint: z.string(),
    message: PushMessage,
    at: Instant,
  })
  .meta({
    id: "OutboxPushRecord",
    description: "Captured outbound Web Push notification in the test-only memory push outbox",
  });
export type OutboxPushRecord = z.infer<typeof OutboxPushRecord>;

export const OutboxResponse = z
  .object({
    mail: z.array(MailItem),
    push: z.array(OutboxPushRecord),
  })
  .meta({
    id: "TestOutboxWithPush",
    description: "Test-only outbox contents (mail and push)",
  });
export type OutboxResponse = z.infer<typeof OutboxResponse>;

const OutboxQuery = TestOutboxQuery.extend({
  user: UserId.optional(),
}).meta({
  description: "Query parameters for filtering the test-only outbox",
  examples: [{ to: "ada@test.local", user: "01950000-0000-7000-8000-000000000001" }],
});

function notFound(reply: FastifyReply, requestId: string): FastifyReply {
  const body: ApiError = { error: { code: "NOT_FOUND", message: "Not found", requestId } };
  return reply.code(ERROR_STATUS.NOT_FOUND).send(body);
}

const OUTBOX_SCHEMA = routeSchema({
  operationId: "getTestOutbox",
  summary: "Read the test outbox",
  description:
    "Test-only: lists captured outbound mail and push notifications, optionally filtered by recipient or user. Answers 404 unless Host and Origin are the app's own. On a tailnet app URL it also needs a session and returns only the signed-in accounts' mail and push, without invite mail for an address whose invite is still pending.",
  tags: ["test-only"],
  auth: "public",
  querystring: OutboxQuery,
  response: {
    status: 200,
    schema: OutboxResponse,
    description: "Captured mail and pushes",
    example: {
      mail: [
        {
          to: "ada@test.local",
          subject: "Sign in to Qotion",
          text: "Your sign-in link is ready.",
          html: null,
          tag: "auth",
          at: "2026-12-09T11:00:00.000Z",
        },
      ],
      push: [],
    },
  },
  errors: ["NOT_FOUND"],
});

/** Test-only outbox read, mounted under `/api/test`. Answers 404 to any Host or Origin but the app's own (S2-13). */
export const outboxRoutes: FastifyPluginAsync<OutboxRoutesOptions> = async (app, opts) => {
  const appUrl = new URL(opts.appUrl);
  const appHost = appUrl.host.toLowerCase();
  const appOrigin = appUrl.origin;

  app.addHook("onRequest", async (req, reply) => {
    const host = req.headers.host?.toLowerCase();
    const origin = req.headers.origin;
    if (host !== appHost) return notFound(reply, req.id);
    if (origin !== undefined && origin !== appOrigin) return notFound(reply, req.id);
  });

  // Why: mail bodies carry sign-in and invite tokens, so a tailnet preview shows a caller only their own.
  const shared = isTailnetAppUrl(opts.appUrl);

  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(
    "/outbox",
    {
      config: { marker: TEST_ROUTES_MARKER },
      schema: OUTBOX_SCHEMA,
    },
    async (req, reply) => {
      const accounts = shared ? await opts.auth.listAccounts(new Headers({ cookie: req.headers.cookie ?? "" })) : [];
      if (shared && accounts.length === 0) return notFound(reply, req.id);
      const ownMail = (to: string): boolean => !shared || accounts.some((a) => a.user.email.toLowerCase() === to.toLowerCase());
      // Why: a session opened before the invite passed the sign-in check, so the token is withheld here too.
      const withheld = new Set<string>();
      for (const { user } of accounts) {
        if (await opts.hasPendingInvite(user.email)) withheld.add(user.email.toLowerCase());
      }
      const ownPush = (userId: string): boolean => !shared || accounts.some((a) => a.user.id === userId);
      return {
        mail: opts.mailer
          .sent(req.query.to)
          .filter((item) => ownMail(item.to) && !(item.tag === "invite" && withheld.has(item.to.toLowerCase())))
          .map((item) => ({
            to: item.to,
            subject: item.subject,
            text: item.text,
            html: item.html ?? null,
            tag: item.tag,
            at: item.at.toISOString(),
          })),
        push: (opts.push?.sent ?? [])
          .filter((item) => ownPush(item.userId) && (req.query.user === undefined || item.userId === req.query.user))
          .map((item) => ({
            userId: item.userId,
            endpoint: item.endpoint,
            message: item.message,
            at: item.at.toISOString(),
          })),
      };
    },
  );
};
