import type { ServiceCtx } from "../../db/ctx.ts";
import type { EmailIds } from "../refs.ts";
import type { ToolEnv } from "../tool.ts";

/** Looks up the members behind the emails an agent used for people; an unknown one is left for the reader to name. */
export async function resolveEmails(env: ToolEnv, ctx: ServiceCtx, emails: readonly string[]): Promise<EmailIds> {
  const wanted = [...new Set(emails.map((email) => email.trim().toLowerCase()))];
  return env.services.memberIdsByEmail(ctx, wanted);
}
