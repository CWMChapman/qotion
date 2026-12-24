import type { BetterAuthPlugin, GenericEndpointContext, User } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

const Body = z.object({ email: z.email(), name: z.string().min(1).max(200).default("Test User") });

function assertTestEmail(email: string): void {
  if (!email.toLowerCase().endsWith("@test.local")) {
    throw new APIError("BAD_REQUEST", { code: "TEST_AUTH_EMAIL", message: "Only @test.local addresses" });
  }
}

/**
 * Test-only sign-in. Called in-process (never HTTP-mounted by identity routes); imported only by
 * http/test-routes/sign-in.ts. Locks: @test.local only, never a user with a Google or OpenID Connect account.
 */
export function testAuthPlugin(): BetterAuthPlugin {
  async function findOrCreate(
    ctx: GenericEndpointContext,
    email: string,
    name: string,
  ): Promise<{ user: User; created: boolean }> {
    const adapter = ctx.context.internalAdapter;
    const found = await adapter.findUserByEmail(email.toLowerCase(), { includeAccounts: true });
    if (found) {
      if (found.accounts.some((a) => a.providerId === "google" || a.providerId === "oidc")) {
        throw new APIError("FORBIDDEN", { code: "FORBIDDEN", message: "User of a real sign-in" });
      }
      return { user: found.user, created: false };
    }
    // Runs the user create hooks (SIGNUP_MODE guard, onUserCreated).
    const user = await adapter.createUser({ email: email.toLowerCase(), name, emailVerified: true }, { method: "email" });
    return { user, created: true };
  }

  return {
    id: "tn-test-auth",
    endpoints: {
      testSignIn: createAuthEndpoint("/tn-test-auth/sign-in", { method: "POST", body: Body }, async (ctx) => {
        assertTestEmail(ctx.body.email);
        const { user, created } = await findOrCreate(ctx, ctx.body.email, ctx.body.name);
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ userId: user.id, created });
      }),
      testEnsureUser: createAuthEndpoint("/tn-test-auth/ensure-user", { method: "POST", body: Body }, async (ctx) => {
        assertTestEmail(ctx.body.email);
        const { user } = await findOrCreate(ctx, ctx.body.email, ctx.body.name);
        return ctx.json({ userId: user.id });
      }),
    },
  };
}
