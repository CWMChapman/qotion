import { createElement } from "react";
import { Body, Button, Container, Heading, Html, Text } from "@react-email/components";
import { render } from "@react-email/render";
import type { InviteRole } from "@tn/core/contracts";

export type InviteEmailInput = {
  workspaceName: string;
  inviterName: string | null;
  role: InviteRole;
  link: string;
  expiresAt: Date;
};

export type RenderedInviteEmail = {
  subject: string;
  html: string;
  text: string;
};

const MAX_SUBJECT_LENGTH = 200;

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
    margin: "0 0 16px",
  },
  button: {
    backgroundColor: "#1f1f1f",
    color: "#ffffff",
    fontSize: "14px",
    fontWeight: "600",
    textDecoration: "none",
    padding: "10px 18px",
    borderRadius: "6px",
    display: "inline-block",
    margin: "4px 0 20px",
  },
  muted: {
    fontSize: "13px",
    lineHeight: "20px",
    color: "#6b6b6b",
    margin: "0 0 8px",
  },
} as const;

function sanitizeHeaderPart(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function formatSubject(inviter: string, workspaceName: string): string {
  const safeInviter = sanitizeHeaderPart(inviter) || "Someone";
  const safeWorkspace = sanitizeHeaderPart(workspaceName);
  const raw = `${safeInviter} invited you to ${safeWorkspace} on Qotion`;
  return raw.replace(/[\r\n]+/g, " ").trim().slice(0, MAX_SUBJECT_LENGTH);
}

function formatRoleLabel(role: InviteRole): string {
  switch (role) {
    case "admin":
      return "an admin";
    case "member":
      return "a member";
  }
}

export async function renderInviteEmail(input: InviteEmailInput): Promise<RenderedInviteEmail> {
  const inviter = input.inviterName?.trim() || "Someone";
  const subject = formatSubject(inviter, input.workspaceName);
  const expiresDate = input.expiresAt.toISOString().slice(0, 10);
  const roleLabel = formatRoleLabel(input.role);

  const element = createElement(
    Html,
    null,
    createElement(
      Body,
      { style: styles.body },
      createElement(
        Container,
        { style: styles.container },
        createElement(Heading, { style: styles.heading }, "You're invited to ", input.workspaceName),
        createElement(
          Text,
          { style: styles.text },
          inviter,
          " invited you to join ",
          input.workspaceName,
          " on Qotion as ",
          roleLabel,
          ".",
        ),
        createElement(Button, { href: input.link, style: styles.button }, "Join workspace"),
        createElement(Text, { style: styles.muted }, "This invitation expires on ", expiresDate, "."),
        createElement(Text, { style: styles.muted }, "If you weren't expecting this, ignore it."),
      ),
    ),
  );

  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true }),
  ]);

  return { subject, html, text };
}
