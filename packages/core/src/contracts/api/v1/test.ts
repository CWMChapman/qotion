import { z } from "zod";
import { UserId } from "../../ids.ts";
import { Instant } from "../../stored/date.ts";

const EXAMPLE_MAIL_ITEM = {
  to: "ada@test.local",
  subject: "Sign in to Qotion",
  text: "Your sign-in link is ready.",
  html: null,
  tag: "auth",
  at: "2026-12-09T11:00:00.000Z",
};

export const TestSignInRequest = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email())
      .pipe(
        z
          .string()
          .max(254)
          .refine((email) => email.endsWith("@test.local"), {
            message: "Test sign-in email must end with @test.local",
          }),
      ),
    name: z.string().trim().min(1).max(80),
  })
  .meta({
    id: "TestSignInRequest",
    description: "Test-only sign-in request restricted to @test.local addresses",
    examples: [{ email: "ada@test.local", name: "Ada Lovelace" }],
  });
export type TestSignInRequest = z.infer<typeof TestSignInRequest>;

export const TestSignInResponse = z
  .object({
    userId: UserId,
    accountIndex: z.number().int().min(0).max(4),
    created: z.boolean(),
  })
  .meta({
    id: "TestSignInResponse",
    description: "Test-only sign-in response",
    examples: [
      {
        userId: "01950000-0000-7000-8000-000000000001",
        accountIndex: 0,
        created: true,
      },
    ],
  });
export type TestSignInResponse = z.infer<typeof TestSignInResponse>;

export const MailItem = z
  .object({
    to: z.string(),
    subject: z.string(),
    text: z.string(),
    html: z.string().nullable(),
    tag: z.string(),
    at: Instant,
  })
  .meta({
    id: "MailItem",
    description: "Captured outbound email in the test-only memory mailer outbox",
    examples: [EXAMPLE_MAIL_ITEM],
  });
export type MailItem = z.infer<typeof MailItem>;

export const TestOutbox = z
  .object({
    mail: z.array(MailItem),
    push: z.array(z.never()),
  })
  .meta({
    id: "TestOutbox",
    description: "Test-only outbox contents",
    examples: [{ mail: [EXAMPLE_MAIL_ITEM], push: [] }],
  });
export type TestOutbox = z.infer<typeof TestOutbox>;

export const TestOutboxQuery = z
  .object({
    to: z.string().max(254).optional(),
  })
  .meta({
    description: "Query parameters for filtering the test-only outbox",
    examples: [{ to: "ada@test.local" }],
  });
export type TestOutboxQuery = z.infer<typeof TestOutboxQuery>;
