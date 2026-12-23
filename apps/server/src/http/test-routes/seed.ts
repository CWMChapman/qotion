import { UserId, WorkspaceId, type WorkspaceRole } from "@tn/core/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { ServiceCtx } from "../../db/ctx.ts";
import { AppError } from "../../errors.ts";
import { newId } from "../../ids.ts";
import type { Auth, AuthUser } from "../../infra/auth/port.ts";
import { routeSchema } from "../route-doc.ts";
import { TEST_ROUTES_MARKER } from "./marker.ts";
import { ensureTestUser } from "./sign-in.ts";

const TEST_DOMAIN = "@test.local";

const SeedMemberBody = z.object({
  workspaceSlug: z.string().min(1).max(100),
  email: z.string().min(3).max(254),
  name: z.string().min(1).max(100).optional(),
  role: z.enum(["member", "admin"]),
});

const SeedMemberResponse = z.object({ userId: UserId, workspaceId: WorkspaceId }).meta({ id: "TestSeedMemberResponse" });

/** The one workspace operation this route uses; structural, so the route depends on no module internals. */
export interface SeedWorkspaces {
  addMember(ctx: ServiceCtx, input: { userId: UserId; role: WorkspaceRole }): Promise<unknown>;
}

/** A slug resolved to its workspace id and owner; `null` when no workspace has that slug. */
export type ResolvedWorkspace = { workspaceId: string; owner: AuthUser };

export interface SeedRoutesOptions {
  workspaces: SeedWorkspaces;
  auth: Auth;
  /** Maps a workspace slug to its id and owner (the composition root supplies the real one). */
  resolveWorkspace: (slug: string) => Promise<ResolvedWorkspace | null>;
}

/**
 * Test-only seed route mounted under `/api/test`. It acts as the workspace owner, so the activity row
 * is attributed to a real user, and it only touches `@test.local` accounts.
 */
export const seedRoutes: FastifyPluginAsync<SeedRoutesOptions> = async (app, opts) => {
  const { workspaces, auth, resolveWorkspace } = opts;

  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.post(
    "/seed/member",
    {
      config: { marker: TEST_ROUTES_MARKER },
      schema: routeSchema({
        operationId: "seedTestMember",
        summary: "Seed a workspace member",
        description:
          "Test-only: adds a @test.local user to a workspace as its owner. Refuses unless the owner and the target are @test.local. Adding an existing member succeeds without change.",
        tags: ["test-only"],
        auth: "public",
        method: "POST",
        body: SeedMemberBody,
        response: {
          status: 200,
          schema: SeedMemberResponse,
          description: "The member's user id and the workspace id",
          example: { userId: "01950000-0000-7000-8000-000000000001", workspaceId: "01950000-0000-7000-8000-000000000010" },
        },
        errors: ["FORBIDDEN", "NOT_FOUND"],
      }),
    },
    async (req) => {
      const { workspaceSlug, email, name, role } = req.body;
      const resolved = await resolveWorkspace(workspaceSlug);
      if (resolved === null) throw new AppError("NOT_FOUND");
      if (!resolved.owner.email.endsWith(TEST_DOMAIN) || !email.endsWith(TEST_DOMAIN)) {
        throw new AppError("FORBIDDEN");
      }

      const workspaceId = WorkspaceId.parse(resolved.workspaceId);
      const userId = await ensureTestUser(auth, { email, name: name ?? email.slice(0, email.indexOf("@")) });
      const ownerCtx: ServiceCtx = {
        actor: { kind: "user", userId: resolved.owner.id },
        accountIndex: null,
        sessionId: null,
        requestId: req.id,
        clientMutationId: newId(),
        now: new Date(),
        workspaceId,
      };
      try {
        await workspaces.addMember(ownerCtx, { userId, role });
      } catch (err) {
        // Re-seeding an existing member is a no-op: the user is already in the workspace.
        if (!(err instanceof AppError && err.code === "CONFLICT")) throw err;
      }
      return { userId, workspaceId };
    },
  );
};
