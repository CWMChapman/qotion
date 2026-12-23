import { createTransport, type SendMailOptions } from "nodemailer";
import type { Mailer, MailMessage } from "./port.ts";

/** The part of a nodemailer transporter we use; a real `Transporter` satisfies it. */
export interface SmtpTransport {
  sendMail(options: SendMailOptions): Promise<unknown>;
}

export interface SmtpMailerOptions {
  url: string;
  from: string;
  /** Tests pass a nodemailer transport (e.g. `jsonTransport`); production omits it. */
  transport?: SmtpTransport;
}

/** CR and LF in a header field would let a caller inject extra headers. */
const stripLineBreaks = (value: string): string => value.replace(/[\r\n]/g, "");

export function createSmtpMailer(opts: SmtpMailerOptions): Mailer {
  const transport: SmtpTransport = opts.transport ?? createTransport(opts.url);
  return {
    kind: "smtp",
    async send(msg: MailMessage) {
      await transport.sendMail({
        from: opts.from,
        to: stripLineBreaks(msg.to),
        subject: stripLineBreaks(msg.subject),
        text: msg.text,
        ...(msg.html === undefined ? {} : { html: msg.html }),
      });
    },
  };
}
