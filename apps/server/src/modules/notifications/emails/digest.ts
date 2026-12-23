import { type EmailLink, type RenderedEmail, displayTitle, renderEmailLayout } from "./layout.ts";

export type DigestItem = {
  pageTitle: string | null;
  summary: string | null;
  link: string;
};

export type DigestEmailInput = {
  workspaceName: string;
  items: readonly DigestItem[];
};

function itemLabel(item: DigestItem): string {
  const title = displayTitle(item.pageTitle);
  const summary = item.summary?.trim();
  return summary ? `${title}: ${summary}` : title;
}

export function renderDigestEmail(input: DigestEmailInput): Promise<RenderedEmail> {
  const count = input.items.length;
  const noun = count === 1 ? "notification" : "notifications";
  const links: EmailLink[] = input.items.map((item) => ({ label: itemLabel(item), href: item.link }));
  return renderEmailLayout({
    subject: `${count} new ${noun} in ${input.workspaceName}`,
    heading: "Your daily digest",
    paragraphs: [`${count} ${noun} from the last 24 hours.`],
    links,
    workspaceName: input.workspaceName,
  });
}
