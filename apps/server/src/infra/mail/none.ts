import type { Mailer } from "./port.ts";

/** Structural subset of a pino logger. */
export interface MailLogger {
  info: (obj: Record<string, unknown>, msg: string) => void;
}

/** `MAILER=none`: nothing is sent; the attempt is logged without the body. */
export function createNoneMailer(log: MailLogger): Mailer {
  return {
    kind: "none",
    async send(msg) {
      log.info({ to: msg.to, subject: msg.subject, tag: msg.tag }, "mail not sent (MAILER=none)");
    },
  };
}
