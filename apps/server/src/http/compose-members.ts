import type { UserId } from "@tn/core/contracts";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/client.ts";
import type { WriteDeps } from "../db/withWrite.ts";
import { newId } from "../ids.ts";
import { getUsersByIds } from "../modules/identity/index.ts";
import {
  createMemberService,
  createTeamGate,
  createTeamMembershipService,
  createTeamService,
  membersPlugin,
  teamMembershipPlugin,
  teamsPlugin,
  type WorkspaceAccess,
  type WorkspaceHooks,
} from "../modules/workspaces/index.ts";

export type MembersInput = {
  app: FastifyInstance;
  db: Db;
  write: WriteDeps;
  access: WorkspaceAccess;
  hooks: Pick<WorkspaceHooks, "emitAccessChanged" | "runTeamDeleting" | "emitTeamDeleted">;
};

/**
 * Members, teams and team membership. Invitations are not mounted here: their `send-invite-email` job
 * and signup gate are exported from `modules/workspaces/index.ts`, and the invitations composition mounts
 * the invitations plugin together with them.
 */
export function composeMembers(input: MembersInput) {
  const { app, db, write, access, hooks } = input;
  const log = { error: (obj: unknown, msg?: string) => app.log.error({ detail: obj }, msg) };
  const users = { getUsersByIds: (ids: UserId[], on?: Pick<Db, "orm">) => getUsersByIds(on ?? db, ids) };
  const members = createMemberService({
    orm: db.orm,
    write,
    newId,
    users,
    hooks,
    access,
    log,
  });
  const teams = createTeamService({ orm: db.orm, write, access, hooks, log, newId });
  const membership = createTeamMembershipService({
    orm: db.orm,
    write,
    gate: createTeamGate(access),
    hooks,
    users,
  });
  const register = async (): Promise<void> => {
    await app.register(membersPlugin({ service: members, access }));
    await app.register(teamsPlugin, { service: teams, access });
    await app.register(teamMembershipPlugin({ service: membership, access }));
  };
  return { teams, membership, register };
}
