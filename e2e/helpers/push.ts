import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { SignedIn } from "./auth.ts";

export interface FakePushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

// SPKI DER for a P-256 key ends with the 65-byte uncompressed point (0x04 || X || Y).
const UNCOMPRESSED_POINT_BYTES = 65;

function base64url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

/** Builds a syntactically valid browser push subscription (P-256 key, 16-byte auth secret) for an allowlisted host. */
export function makeFakePushSubscription(rand: string = randomBytes(4).toString("hex")): FakePushSubscription {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const point = spki.subarray(spki.length - UNCOMPRESSED_POINT_BYTES);
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/cuj10-${rand}`,
    keys: { p256dh: base64url(point), auth: base64url(randomBytes(16)) },
  };
}

/**
 * Registers a fake push subscription for the signed-in account through the public REST API. Headless
 * Chromium cannot reach a real push service, so CUJ-10 asserts on the memory push outbox instead.
 */
export async function registerFakePushSubscription(page: Page, auth: SignedIn): Promise<FakePushSubscription> {
  const sub = makeFakePushSubscription();
  const res = await page.request.post("/api/v1/notifications/push/subscriptions", {
    headers: {
      Origin: baseOrigin(),
      "X-TN-Account": String(auth.accountIndex),
      "X-TN-User": auth.userId,
      "X-TN-Mutation-Id": randomUUID(),
    },
    data: sub,
  });
  if (!res.ok()) {
    throw new Error(`registerFakePushSubscription: failed with ${res.status()}: ${await res.text()}`);
  }
  return sub;
}
