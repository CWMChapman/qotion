import type { BrowserContext } from "@playwright/test";

export interface SignInInput {
  email: string;
  name: string;
}

export interface SignedIn {
  userId: string;
  accountIndex: number;
  slug: string;
  workspaceId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Same default as playwright.config.ts; the Origin header must equal the app origin.
function baseOrigin(): string {
  return new URL(process.env["BASE_URL"] ?? "http://localhost:4319/").origin;
}

function findPersonal(body: unknown): { slug: string; workspaceId: string } | null {
  const workspaces = isRecord(body) && Array.isArray(body["workspaces"]) ? body["workspaces"] : [];
  for (const ws of workspaces) {
    if (isRecord(ws) && ws["kind"] === "personal" && typeof ws["slug"] === "string" && typeof ws["id"] === "string") {
      return { slug: ws["slug"], workspaceId: ws["id"] };
    }
  }
  return null;
}

/**
 * Signs a `@test.local` user into `context` through the test-only sign-in route, then reads the
 * account's personal workspace.
 */
export async function signIn(context: BrowserContext, input: SignInInput): Promise<SignedIn> {
  const origin = baseOrigin();
  const res = await context.request.post("/api/test/sign-in", {
    headers: { Origin: origin },
    data: input,
  });
  if (!res.ok()) throw new Error(`signIn: sign-in failed with ${res.status()}: ${await res.text()}`);
  const body: unknown = await res.json();
  if (!isRecord(body) || typeof body["userId"] !== "string" || typeof body["accountIndex"] !== "number") {
    throw new Error("signIn: unexpected sign-in response");
  }
  const { userId, accountIndex } = body;

  const list = await context.request.get("/api/v1/workspaces", {
    headers: { "X-TN-Account": String(accountIndex), "X-TN-User": userId },
  });
  if (!list.ok()) throw new Error(`signIn: listing workspaces failed with ${list.status()}`);
  const personal = findPersonal(await list.json());
  if (personal !== null) return { userId, accountIndex, ...personal };
  throw new Error("signIn: no personal workspace in the workspace list");
}
