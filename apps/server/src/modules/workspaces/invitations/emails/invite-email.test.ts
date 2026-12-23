import { describe, expect, it } from "vitest";
import { renderInviteEmail } from "./invite-email.ts";

const BASE_INPUT = {
  workspaceName: "Acme Corp",
  inviterName: "Alice",
  role: "member" as const,
  link: "https://qotion.example.com/invite/tok_12345",
  expiresAt: new Date("2026-12-16T00:00:00.000Z"),
};

describe("renderInviteEmail", () => {
  it("escapes HTML/script tags in workspaceName and inviterName", async () => {
    const result = await renderInviteEmail({
      ...BASE_INPUT,
      workspaceName: '<script>alert("xss")</script>',
      inviterName: '<img src=x onerror="alert(1)">',
    });

    expect(result.html).not.toContain("<script>");
    expect(result.html).not.toContain("<img");
    expect(result.html).toContain("&lt;script&gt;");
    expect(result.html).toContain("&lt;img");
  });

  it("strips CR/LF from subject and caps length at 200 chars", async () => {
    const result = await renderInviteEmail({
      ...BASE_INPUT,
      inviterName: "Alice\r\nBcc: attacker@evil.com",
      workspaceName: "Workspace\n\rName",
    });

    expect(result.subject).not.toMatch(/[\r\n]/);
    expect(result.subject).toBe("Alice Bcc: attacker@evil.com invited you to Workspace Name on Qotion");

    const longResult = await renderInviteEmail({
      ...BASE_INPUT,
      workspaceName: "W".repeat(250),
    });
    expect(longResult.subject.length).toBeLessThanOrEqual(200);
  });

  it("includes the link in text and exactly once in an href in html", async () => {
    const result = await renderInviteEmail(BASE_INPUT);

    expect(result.text).toContain(BASE_INPUT.link);

    const hrefMatches = result.html.match(new RegExp(`href="${BASE_INPUT.link}"`, "g")) ?? [];
    expect(hrefMatches).toHaveLength(1);

    const allLinkMatches = result.html.match(new RegExp(BASE_INPUT.link, "g")) ?? [];
    expect(allLinkMatches).toHaveLength(1);
  });

  it("renders role, expiry date, button text, and ignore notice for null inviter", async () => {
    const result = await renderInviteEmail({
      ...BASE_INPUT,
      inviterName: null,
      role: "admin",
    });

    expect(result.subject).toBe("Someone invited you to Acme Corp on Qotion");
    expect(result.html).toContain("Join workspace");
    expect(result.html).toContain("an admin");
    expect(result.html).toContain("2026-12-16");
    expect(result.html).toContain("If you weren&#x27;t expecting this, ignore it.");
    expect(result.text).toContain("Join workspace");
    expect(result.text).toContain("2026-12-16");
  });
});
