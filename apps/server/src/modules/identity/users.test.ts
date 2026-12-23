import { UserId } from "@tn/core/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, getTestDb } from "../../../test/harness/db.ts";
import { findUserByEmail, getUsersByIds } from "./users.ts";
import { seedUser } from "./test-helpers.ts";

const db = getTestDb();

describe("identity users", () => {
  let verified: Awaited<ReturnType<typeof seedUser>>;
  let unverified: Awaited<ReturnType<typeof seedUser>>;
  const UNKNOWN = "00000000-0000-7000-8000-00000000dead" as UserId;

  beforeAll(async () => {
    verified = await seedUser(db, { email: "A@Test.local", name: "Ada", emailVerified: true });
    unverified = await seedUser(db, { email: "b@test.local", name: "Bo" });
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("getUsersByIds", () => {
    it("returns rows in input order, skips unknown ids, and carries emailVerified", async () => {
      const found = await getUsersByIds(db, [unverified.id, UNKNOWN, verified.id]);
      expect(found).toEqual([
        { id: unverified.id, email: "b@test.local", name: "Bo", image: null, emailVerified: false },
        { id: verified.id, email: "A@Test.local", name: "Ada", image: null, emailVerified: true },
      ]);
    });

    it("returns an empty list for no ids or only unknown ids", async () => {
      expect(await getUsersByIds(db, [])).toEqual([]);
      expect(await getUsersByIds(db, [UNKNOWN])).toEqual([]);
    });
  });

  describe("findUserByEmail", () => {
    it("matches the email case-insensitively", async () => {
      expect(await findUserByEmail(db, "a@test.LOCAL")).toEqual({
        id: verified.id,
        email: "A@Test.local",
        name: "Ada",
        image: null,
      });
      expect(await findUserByEmail(db, "A@Test.local")).toMatchObject({ id: verified.id });
    });

    it("returns null for an unknown email", async () => {
      expect(await findUserByEmail(db, "nobody@test.local")).toBeNull();
    });
  });
});
