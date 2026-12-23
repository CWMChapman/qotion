import { UserId } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { createFakeAuth } from "./fake-auth.ts";

const A = { id: UserId.parse("01900000-0000-7000-8000-0000000000a1"), email: "a@example.com", name: "A", image: null };
const B = { id: UserId.parse("01900000-0000-7000-8000-0000000000b2"), email: "b@example.com", name: "B", image: null };
const headers = new Headers({ cookie: "tn-fake=jar" });

describe("fake auth fidelity", () => {
  it("revoking the first account shifts indexes and fires onSessionRevoked once", async () => {
    const auth = createFakeAuth();
    auth.addDevice("jar", [A, B]);
    const revoked: Array<{ userId: string; sessionId: string }> = [];
    auth.onSessionRevoked(async (e) => {
      revoked.push(e);
    });
    const [first] = await auth.listAccounts(headers);
    await auth.revoke(first!.sessionId);

    const accounts = await auth.listAccounts(headers);
    expect(accounts.map((a) => ({ index: a.index, id: a.user.id }))).toEqual([{ index: 0, id: B.id }]);
    await expect(auth.resolveSession(headers, 0, B.id)).resolves.toMatchObject({ accountIndex: 0 });
    await expect(auth.resolveSession(headers, 1, B.id)).rejects.toMatchObject({ code: "ACCOUNT_NOT_SIGNED_IN" });
    expect(revoked).toEqual([{ userId: A.id, sessionId: first!.sessionId }]);
  });
});
