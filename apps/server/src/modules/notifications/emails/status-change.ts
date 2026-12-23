import { type RenderedEmail, displayName, displayTitle, renderEmailLayout } from "./layout.ts";

export type StatusChangeEmailInput = {
  workspaceName: string;
  actorName: string | null;
  pageTitle: string | null;
  propertyName: string;
  fromLabel: string | null;
  toLabel: string;
  link: string;
};

export function renderStatusChangeEmail(input: StatusChangeEmailInput): Promise<RenderedEmail> {
  const actor = displayName(input.actorName);
  const page = displayTitle(input.pageTitle);
  const from = input.fromLabel?.trim() || "(empty)";
  return renderEmailLayout({
    subject: `${actor} changed ${input.propertyName} in ${page}`,
    heading: "Status changed",
    paragraphs: [
      `${actor} changed ${input.propertyName} in "${page}" from ${from} to ${input.toLabel}.`,
    ],
    links: [{ label: "Open page", href: input.link }],
    workspaceName: input.workspaceName,
  });
}
