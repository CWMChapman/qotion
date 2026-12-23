import { type RenderedEmail, displayName, displayTitle, renderEmailLayout } from "./layout.ts";

export type AssignedEmailInput = {
  workspaceName: string;
  actorName: string | null;
  pageTitle: string | null;
  propertyName: string;
  link: string;
};

export function renderAssignedEmail(input: AssignedEmailInput): Promise<RenderedEmail> {
  const actor = displayName(input.actorName);
  const page = displayTitle(input.pageTitle);
  return renderEmailLayout({
    subject: `${actor} assigned you to ${page}`,
    heading: "You were assigned",
    paragraphs: [`${actor} added you to ${input.propertyName} in "${page}".`],
    links: [{ label: "Open page", href: input.link }],
    workspaceName: input.workspaceName,
  });
}
