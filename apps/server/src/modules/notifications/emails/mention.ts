import { type RenderedEmail, displayName, displayTitle, excerptParagraphs, renderEmailLayout } from "./layout.ts";

export type MentionEmailInput = {
  workspaceName: string;
  actorName: string | null;
  pageTitle: string | null;
  excerpt: string | null;
  link: string;
};

export function renderMentionEmail(input: MentionEmailInput): Promise<RenderedEmail> {
  const actor = displayName(input.actorName);
  const page = displayTitle(input.pageTitle);
  return renderEmailLayout({
    subject: `${actor} mentioned you in ${page}`,
    heading: "You were mentioned",
    paragraphs: [`${actor} mentioned you in "${page}".`, ...excerptParagraphs(input.excerpt)],
    links: [{ label: "Open in Qotion", href: input.link }],
    workspaceName: input.workspaceName,
  });
}
