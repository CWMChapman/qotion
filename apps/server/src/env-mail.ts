import { z } from "zod";
import { optional, type NodeEnv } from "./env-schema.ts";

export interface MailerConfig {
  kind: "smtp" | "memory" | "none";
  smtpUrl: string | undefined;
  from: string;
}

export const mailEnvFields = {
  MAILER: optional(z.enum(["smtp", "memory", "none"])),
  SMTP_URL: optional(z.string().regex(/^smtps?:\/\/\S+$/)),
  MAIL_FROM: optional(z.string().min(1)),
};

type MailSource = z.infer<z.ZodObject<typeof mailEnvFields>>;

export function resolveMailer(
  s: MailSource,
  nodeEnv: NodeEnv,
  errors: Set<string>,
): MailerConfig {
  const defaultKind = nodeEnv === "test" ? "memory" : s.SMTP_URL !== undefined ? "smtp" : "none";
  const kind = s.MAILER ?? defaultKind;
  if (nodeEnv === "production" && kind === "memory") errors.add("MAILER");
  if (kind === "smtp" && s.SMTP_URL === undefined) errors.add("SMTP_URL");
  return {
    kind,
    smtpUrl: s.SMTP_URL,
    from: s.MAIL_FROM ?? "Qotion <noreply@example.invalid>",
  };
}
