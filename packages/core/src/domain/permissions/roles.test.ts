import type { TeamVisibility, WorkspaceRole } from "@tn/core/contracts";
import { describe, expect, it } from "vitest";
import { WORKSPACE_ROLE_RANK, assignableInviteRoles, canSetRole, teamJoinOutcome } from "./roles.ts";

const ROLES: readonly WorkspaceRole[] = ["owner", "admin", "member"];

describe("assignableInviteRoles", () => {
  it.each<[WorkspaceRole, readonly string[]]>([
    ["owner", ["admin", "member"]],
    ["admin", ["admin", "member"]],
    ["member", []],
  ])("%s may invite %j", (role, expected) => {
    expect(assignableInviteRoles(role)).toEqual(expected);
  });
});

describe("canSetRole (actor, target current, new role)", () => {
  const expected = (actor: WorkspaceRole, target: WorkspaceRole, next: WorkspaceRole): boolean => {
    if (actor === "owner") return true;
    if (actor === "member") return false;
    return target !== "owner" && next !== "owner";
  };
  const matrix = ROLES.flatMap((actor) =>
    ROLES.flatMap((target) => ROLES.map((next) => ({ actor, target, next, allowed: expected(actor, target, next) }))),
  );

  it("covers the full 3x3x3 matrix", () => {
    expect(matrix).toHaveLength(27);
  });

  it.each(matrix)("$actor sets a $target to $next: $allowed", ({ actor, target, next, allowed }) => {
    expect(canSetRole(actor, target, next)).toBe(allowed);
  });

  it("admin cannot promote to owner or touch an owner", () => {
    expect(canSetRole("admin", "member", "owner")).toBe(false);
    expect(canSetRole("admin", "owner", "member")).toBe(false);
    expect(canSetRole("admin", "member", "admin")).toBe(true);
  });
});

describe("teamJoinOutcome", () => {
  it.each<[TeamVisibility, "join" | "request" | "deny"]>([
    ["open", "join"],
    ["closed", "request"],
    ["private", "deny"],
  ])("%s -> %s", (visibility, outcome) => {
    expect(teamJoinOutcome(visibility)).toBe(outcome);
  });
});

describe("WORKSPACE_ROLE_RANK", () => {
  it("orders member < admin < owner", () => {
    expect(WORKSPACE_ROLE_RANK.member).toBeLessThan(WORKSPACE_ROLE_RANK.admin);
    expect(WORKSPACE_ROLE_RANK.admin).toBeLessThan(WORKSPACE_ROLE_RANK.owner);
  });
});
