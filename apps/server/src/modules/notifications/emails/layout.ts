import { createElement, type ReactElement } from "react";
import { Body, Container, Heading, Html, Link, Text } from "@react-email/components";
import { render } from "@react-email/render";

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
};

export type EmailLink = {
  label: string;
  href: string;
};

export type EmailLayoutInput = {
  subject: string;
  heading: string;
  paragraphs: readonly string[];
  links: readonly EmailLink[];
  workspaceName: string;
};

const MAX_SUBJECT_LENGTH = 140;
const NAME_FALLBACK = "Someone";
const TITLE_FALLBACK = "Untitled page";

const styles = {
  body: {
    backgroundColor: "#ffffff",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    color: "#1f1f1f",
    margin: "0",
    padding: "24px 0",
  },
  container: {
    maxWidth: "520px",
    margin: "0 auto",
    padding: "24px",
  },
  heading: {
    fontSize: "20px",
    fontWeight: "600",
    margin: "0 0 16px",
  },
  text: {
    fontSize: "15px",
    lineHeight: "24px",
    margin: "0 0 12px",
  },
  link: {
    color: "#1f1f1f",
    textDecoration: "underline",
  },
  muted: {
    fontSize: "13px",
    lineHeight: "20px",
    color: "#6b6b6b",
    margin: "24px 0 0",
  },
} as const;

/** Collapses CR/LF so a user-supplied value can never add a mail header, then caps length. */
export function sanitizeSubject(raw: string): string {
  const oneLine = raw.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return Array.from(oneLine).slice(0, MAX_SUBJECT_LENGTH).join("");
}

export function displayName(name: string | null): string {
  return name?.trim() || NAME_FALLBACK;
}

export function displayTitle(title: string | null): string {
  return title?.trim() || TITLE_FALLBACK;
}

export function excerptParagraphs(excerpt: string | null): string[] {
  const trimmed = excerpt?.trim() ?? "";
  return trimmed ? [`"${trimmed}"`] : [];
}

function linkElements(links: readonly EmailLink[]): ReactElement[] {
  return links.map((link) =>
    createElement(
      Text,
      { style: styles.text, key: link.href },
      createElement(Link, { href: link.href, style: styles.link }, link.label),
    ),
  );
}

export async function renderEmailLayout(input: EmailLayoutInput): Promise<RenderedEmail> {
  const children: ReactElement[] = [
    createElement(Heading, { style: styles.heading }, input.heading),
    ...input.paragraphs.map((paragraph, index) =>
      createElement(Text, { style: styles.text, key: `p${index}` }, paragraph),
    ),
    ...linkElements(input.links),
    createElement(
      Text,
      { style: styles.muted },
      "You are receiving this because of activity in ",
      input.workspaceName,
      " on Qotion.",
    ),
  ];

  const element = createElement(
    Html,
    null,
    createElement(Body, { style: styles.body }, createElement(Container, { style: styles.container }, ...children)),
  );

  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject: sanitizeSubject(input.subject), html, text };
}
