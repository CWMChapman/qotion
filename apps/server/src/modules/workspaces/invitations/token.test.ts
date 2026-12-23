import { InvitationId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { hashInviteToken, inviteLink, maskEmail, mintInviteToken, newNonce } from "./token.ts";

const ID = InvitationId.parse("01950000-0000-7000-8000-000000000050");
const SECRET = "test-invite-secret-32-bytes-minimum";

describe("invite token", () => {
  it("mintInviteToken is deterministic for the same secret, id and nonce", () => {
    const t1 = mintInviteToken(SECRET, ID, "nonce-1");
    const t2 = mintInviteToken(SECRET, ID, "nonce-1");
    expect(t1).toBe(t2);
    expect(t1.length).toBe(43);
  });

  it("different nonces produce different tokens", () => {
    const t1 = mintInviteToken(SECRET, ID, newNonce());
    const t2 = mintInviteToken(SECRET, ID, newNonce());
    expect(t1).not.toBe(t2);
  });

  it("hashInviteToken produces a 64-char lowercase hex SHA-256 digest", () => {
    const token = mintInviteToken(SECRET, ID, "nonce-1");
    const hash = hashInviteToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashInviteToken(token));
  });

  it("inviteLink and maskEmail format cleanly", () => {
    expect(inviteLink("http://localhost:4346/", "abc")).toBe("http://localhost:4346/invite/abc");
    expect(maskEmail("grace@example.com")).toBe("g***@example.com");
    expect(maskEmail(null)).toBeNull();
  });
});
