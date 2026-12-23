import { type RenderedEmail, displayName, displayTitle, excerptParagraphs, renderEmailLayout } from "./layout.ts";

export type CommentEmailInput = {
  workspaceName: string;
  actorName: string | null;
  pageTitle: string | null;
  excerpt: string | null;
  link: string;
};

export function renderCommentEmail(input: CommentEmailInput): Promise<RenderedEmail> {
  const actor = displayName(input.actorName);
  const page = displayTitle(input.pageTitle);
  return renderEmailLayout({
    subject: `${actor} commented on ${page}`,
    heading: "New comment",
    paragraphs: [`${actor} commented on "${page}".`, ...excerptParagraphs(input.excerpt)],
    links: [{ label: "View comment", href: input.link }],
    workspaceName: input.workspaceName,
  });
}
