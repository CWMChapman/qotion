import type { SendInviteEmailV1 } from "@tn/core/contracts";
import type { Mailer } from "../../../infra/mail/port.ts";
import type { InviteEmailInput, RenderedInviteEmail } from "./emails/invite-email.ts";
import type { InvitationLog, InvitationService } from "./service.ts";

export type SendInviteEmailHandlerDeps = {
  service: Pick<InvitationService, "loadEmailData">;
  mailer: Mailer;
  render: (input: InviteEmailInput) => Promise<RenderedInviteEmail>;
  log: InvitationLog;
};

export function createSendInviteEmailHandler(deps: SendInviteEmailHandlerDeps) {
  return async (payload: SendInviteEmailV1): Promise<void> => {
    if (deps.mailer.kind === "none") {
      deps.log.info({ invitationId: payload.invitationId, skipped: "mailer_none" }, "invite email skipped");
      return;
    }
    const data = await deps.service.loadEmailData(payload.invitationId);
    if (data === null) return;
    const { subject, html, text } = await deps.render({
      workspaceName: data.workspaceName,
      inviterName: data.inviterName,
      role: data.role,
      link: data.link,
      expiresAt: data.expiresAt,
    });
    try {
      await deps.mailer.send({ to: data.to, subject, text, html, tag: "invite" });
    } catch {
      deps.log.error({ invitationId: payload.invitationId }, "invite email send failed");
      throw new Error("invite email send failed");
    }
  };
}
