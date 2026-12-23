import type { TeamId, UserId, WorkspaceId, WorkspaceRole } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { type AccessFacts, type Actor, AGENT_ACCESS, ALL_ACTIONS } from "./actions.ts";
import { type CommentMutationAction, canMutateComment } from "./comments.ts";
import { can } from "./policy.ts";

const AUTHOR = "00000000-0000-4000-8000-0000000000a1" as UserId;
const OTHER = "00000000-0000-4000-8000-0000000000a2" as UserId;
const WORKSPACE = "00000000-0000-4000-8000-000000000002" as WorkspaceId;
const TEAM = "00000000-0000-4000-8000-000000000003" as TeamId;

const user = (userId: UserId): Actor => ({ kind: "user", userId });
const agent = (userId: UserId, scope: "read" | "read_write"): Actor => ({
  kind: "agent",
  userId,
  clientId: "mcp-1",
  scope,
});

function facts(role: WorkspaceRole | null, readable: boolean): AccessFacts {
  return {
    workspaceId: WORKSPACE,
    membership: role ? { role } : null,
    team: { id: TEAM, visibility: readable ? "open" : "private", membership: null },
  };
}

const COMMENT_ACTIONS = ["comment.read", "comment.create", "comment.resolve", "comment.update", "comment.delete"] as const;

describe("comment actions in can()", () => {
  it.each(COMMENT_ACTIONS)("%s: reader member allowed, non-reader and non-member denied", (action) => {
    expect(can(user(OTHER), action, facts("member", true))).toBe(true);
    expect(can(user(OTHER), action, facts("member", false))).toBe(false);
    expect(can(user(OTHER), action, facts(null, true))).toBe(false);
  });

  it("agent access: read maps to read, the rest to write", () => {
    expect(AGENT_ACCESS["comment.read"]).toBe("read");
    for (const action of COMMENT_ACTIONS.filter((a) => a !== "comment.read")) expect(AGENT_ACCESS[action]).toBe("write");
    expect(Object.keys(AGENT_ACCESS).sort()).toEqual([...ALL_ACTIONS].sort());
  });

  it("a read-scope agent can read comments but cannot create or resolve", () => {
    expect(can(agent(AUTHOR, "read"), "comment.read", facts("member", true))).toBe(true);
    expect(can(agent(AUTHOR, "read"), "comment.create", facts("member", true))).toBe(false);
    expect(can(agent(AUTHOR, "read"), "comment.resolve", facts("member", true))).toBe(false);
    expect(can(agent(AUTHOR, "read_write"), "comment.create", facts("member", true))).toBe(true);
  });
});

type Row = { name: string; actor: Actor; role: WorkspaceRole | null; readable: boolean; action: CommentMutationAction; allowed: boolean };

const ROWS: Row[] = [
  { name: "author updates", actor: user(AUTHOR), role: "member", readable: true, action: "comment.update", allowed: true },
  { name: "author deletes", actor: user(AUTHOR), role: "member", readable: true, action: "comment.delete", allowed: true },
  { name: "non-author member updates", actor: user(OTHER), role: "member", readable: true, action: "comment.update", allowed: false },
  { name: "non-author admin updates", actor: user(OTHER), role: "admin", readable: true, action: "comment.update", allowed: false },
  { name: "non-author member deletes", actor: user(OTHER), role: "member", readable: true, action: "comment.delete", allowed: false },
  { name: "admin deletes", actor: user(OTHER), role: "admin", readable: true, action: "comment.delete", allowed: true },
  { name: "owner deletes", actor: user(OTHER), role: "owner", readable: true, action: "comment.delete", allowed: true },
  { name: "admin deletes without page.read", actor: user(OTHER), role: "admin", readable: false, action: "comment.delete", allowed: false },
  { name: "author updates without page.read", actor: user(AUTHOR), role: "member", readable: false, action: "comment.update", allowed: false },
  { name: "author deletes without page.read", actor: user(AUTHOR), role: "member", readable: false, action: "comment.delete", allowed: false },
  { name: "non-member author updates", actor: user(AUTHOR), role: null, readable: true, action: "comment.update", allowed: false },
  { name: "read agent author updates", actor: agent(AUTHOR, "read"), role: "member", readable: true, action: "comment.update", allowed: false },
  { name: "read agent author deletes", actor: agent(AUTHOR, "read"), role: "member", readable: true, action: "comment.delete", allowed: false },
  { name: "read_write agent author updates", actor: agent(AUTHOR, "read_write"), role: "member", readable: true, action: "comment.update", allowed: true },
  { name: "read_write agent acting for an admin deletes foreign", actor: agent(OTHER, "read_write"), role: "admin", readable: true, action: "comment.delete", allowed: true },
];

describe("canMutateComment", () => {
  it.each(ROWS)("$name -> $allowed", ({ actor, role, readable, action, allowed }) => {
    expect(canMutateComment(actor, action, { facts: facts(role, readable), authorId: AUTHOR })).toBe(allowed);
  });
});
