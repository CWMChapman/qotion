export type MailMessage = { to: string; subject: string; text: string; html?: string; tag: string };

export interface Mailer {
  readonly kind: "smtp" | "memory" | "none";
  send(msg: MailMessage): Promise<void>;
}

export interface MemoryMailer extends Mailer {
  readonly kind: "memory";
  sent(to?: string): Array<MailMessage & { at: Date }>;
}
