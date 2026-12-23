import { describe, expect, it } from "vitest";
import { renderCommentEmail } from "./comment.ts";
import { renderDigestEmail } from "./digest.ts";
import { renderMentionEmail } from "./mention.ts";
import { renderStatusChangeEmail } from "./status-change.ts";
import { sanitizeSubject } from "./layout.ts";

const LINK = "https://qotion.example.com/n/3f2b8c1e-0000-4000-8000-000000000001";

const MENTION = {
  workspaceName: "Acme Corp",
  actorName: "Alice",
  pageTitle: "Roadmap",
  excerpt: "please look at this",
  link: LINK,
};

describe("email templates", () => {
  it("escapes markup in titles and names", async () => {
    const result = await renderMentionEmail({
      ...MENTION,
      pageTitle: "<script>x</script>",
      actorName: '<img src=x onerror="alert(1)">',
    });

    expect(result.html).not.toContain("<script>");
    expect(result.html).not.toContain("<img");
    expect(result.html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(result.html).toContain("&lt;img");
  });

  it("keeps the subject on one line and within 140 characters", async () => {
    const result = await renderMentionEmail({
      ...MENTION,
      actorName: "Alice\r\nBcc: x",
      pageTitle: "P".repeat(300),
    });

    expect(result.subject).not.toMatch(/[\r\n]/);
    expect(result.subject.startsWith("Alice Bcc: x mentioned you in PPP")).toBe(true);
    expect(Array.from(result.subject).length).toBeLessThanOrEqual(140);
    expect(sanitizeSubject("a\r\nBcc: x")).toBe("a Bcc: x");
  });

  it("puts the link in the plain-text alternative and the html href", async () => {
    const result = await renderMentionEmail(MENTION);

    expect(result.text).toContain(LINK);
    expect(result.html.match(new RegExp(`href="${LINK}"`, "g"))).toHaveLength(1);
  });

  it("uses fallbacks for missing actor and title", async () => {
    const result = await renderCommentEmail({
      ...MENTION,
      actorName: null,
      pageTitle: "  ",
      excerpt: null,
    });

    expect(result.subject).toBe("Someone commented on Untitled page");
    expect(result.html).toContain("New comment");
  });

  it("renders the status change from and to labels", async () => {
    const result = await renderStatusChangeEmail({
      workspaceName: "Acme Corp",
      actorName: "Bob",
      pageTitle: "Launch",
      propertyName: "Status",
      fromLabel: "Todo",
      toLabel: "Done",
      link: LINK,
    });

    expect(result.subject).toBe("Bob changed Status in Launch");
    expect(result.text).toContain('changed Status in "Launch" from Todo to Done.');
    expect(result.text).toContain(LINK);
  });

  it("lists one link per digest item", async () => {
    const links = [1, 2, 3].map((n) => `https://qotion.example.com/n/item-${n}`);
    const result = await renderDigestEmail({
      workspaceName: "Acme Corp",
      items: [
        { pageTitle: "One", summary: "first", link: links[0] ?? "" },
        { pageTitle: null, summary: null, link: links[1] ?? "" },
        { pageTitle: "Three", summary: null, link: links[2] ?? "" },
      ],
    });

    expect(result.subject).toBe("3 new notifications in Acme Corp");
    for (const link of links) {
      expect(result.html.match(new RegExp(`href="${link}"`, "g"))).toHaveLength(1);
      expect(result.text).toContain(link);
    }
    expect(result.text).toContain("One: first");
    expect(result.text).toContain("Untitled page");
  });

  it("keeps the workspace name in the footer", async () => {
    const result = await renderDigestEmail({ workspaceName: "Acme Corp", items: [] });

    expect(result.html).toContain("Acme Corp");
    expect(result.text).toContain("Acme Corp");
  });
});
