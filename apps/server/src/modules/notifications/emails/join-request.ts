import { type RenderedEmail, displayName, renderEmailLayout } from "./layout.ts";

export type JoinRequestEmailInput = {
  workspaceName: string;
  actorName: string | null;
  teamName: string;
  link: string;
};

export function renderJoinRequestEmail(input: JoinRequestEmailInput): Promise<RenderedEmail> {
  const actor = displayName(input.actorName);
  return renderEmailLayout({
    subject: `${actor} asked to join ${input.teamName}`,
    heading: "Request to join a teamspace",
    paragraphs: [`${actor} asked to join "${input.teamName}". Teamspace owners can approve or decline the request.`],
    links: [{ label: "Review request", href: input.link }],
    workspaceName: input.workspaceName,
  });
}
