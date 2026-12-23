import type { Env } from "../../env.ts";
import type { Clock } from "../../ids.ts";
import { createMemoryMailer } from "./memory.ts";
import { createNoneMailer, type MailLogger } from "./none.ts";
import { createSmtpMailer } from "./smtp.ts";
import type { Mailer } from "./port.ts";

export interface MailerDeps {
  clock: Clock;
  log: MailLogger;
}

/** Picks the adapter from the validated env (`env.mailer`); callers never branch on the vendor. */
export function createMailer(config: Env["mailer"], deps: MailerDeps): Mailer {
  switch (config.kind) {
    case "memory":
      return createMemoryMailer(deps.clock);
    case "none":
      return createNoneMailer(deps.log);
    case "smtp":
      if (config.smtpUrl === undefined) throw new Error("MAILER=smtp requires SMTP_URL");
      return createSmtpMailer({ url: config.smtpUrl, from: config.from });
  }
}
