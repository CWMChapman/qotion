import type { APIRequestContext } from "@playwright/test";

export interface SeedMemberInput {
  workspaceSlug: string;
  email: string;
  name?: string;
  role: "member" | "admin";
}

export interface SeededMember {
  userId: string;
  workspaceId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Same default as playwright.config.ts; the Origin header must equal the app origin.
function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

/**
 * Seeds a `@test.local` user as a member of an existing workspace via the test-only seed route.
 */
export async function seedMember(request: APIRequestContext, input: SeedMemberInput): Promise<SeededMember> {
  const res = await request.post("/api/test/seed/member", {
    headers: { Origin: baseOrigin() },
    data: input,
  });
  if (!res.ok()) {
    throw new Error(`seedMember: request failed with ${res.status()}: ${await res.text()}`);
  }
  const body: unknown = await res.json();
  if (!isRecord(body) || typeof body["userId"] !== "string" || typeof body["workspaceId"] !== "string") {
    throw new Error("seedMember: unexpected response shape");
  }
  return { userId: body["userId"], workspaceId: body["workspaceId"] };
}
