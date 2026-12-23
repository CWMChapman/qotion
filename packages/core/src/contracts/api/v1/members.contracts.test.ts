import { describe, expect, it } from "vitest";
import { z } from "zod";
import diffCommentCreated from "../../__fixtures__/activity-diff/comment.created/v1.json" with { type: "json" };
import diff0 from "../../__fixtures__/activity-diff/workspace.created/v1.json" with { type: "json" };
import diff1 from "../../__fixtures__/activity-diff/workspace.updated/v1.json" with { type: "json" };
import diff2 from "../../__fixtures__/activity-diff/invitation.created/v1.json" with { type: "json" };
import diff3 from "../../__fixtures__/activity-diff/invitation.revoked/v1.json" with { type: "json" };
import diff4 from "../../__fixtures__/activity-diff/invitation.accepted/v1.json" with { type: "json" };
import diff5 from "../../__fixtures__/activity-diff/member.role_changed/v1.json" with { type: "json" };
import diff6 from "../../__fixtures__/activity-diff/member.removed/v1.json" with { type: "json" };
import diff7 from "../../__fixtures__/activity-diff/member.left/v1.json" with { type: "json" };
import diff8 from "../../__fixtures__/activity-diff/team.created/v1.json" with { type: "json" };
import diff9 from "../../__fixtures__/activity-diff/team.updated/v1.json" with { type: "json" };
import diff10 from "../../__fixtures__/activity-diff/team.member_added/v1.json" with { type: "json" };
import diff11 from "../../__fixtures__/activity-diff/team.member_removed/v1.json" with { type: "json" };
import diff12 from "../../__fixtures__/activity-diff/team.member_left/v1.json" with { type: "json" };
import diff13 from "../../__fixtures__/activity-diff/team.member_role_changed/v1.json" with { type: "json" };
import diff14 from "../../__fixtures__/activity-diff/team.joined/v1.json" with { type: "json" };
import diff15 from "../../__fixtures__/activity-diff/team.join_requested/v1.json" with { type: "json" };
import diff16 from "../../__fixtures__/activity-diff/team.request_approved/v1.json" with { type: "json" };
import diff17 from "../../__fixtures__/activity-diff/team.request_denied/v1.json" with { type: "json" };
import diff18 from "../../__fixtures__/activity-diff/workspace.deleted/v1.json" with { type: "json" };
import diff19 from "../../__fixtures__/activity-diff/team.deleted/v1.json" with { type: "json" };
import diff20 from "../../__fixtures__/activity-diff/invitation.declined/v1.json" with { type: "json" };
import sendInviteEmailV1 from "../../__fixtures__/send-invite-email/v1.json" with { type: "json" };
import * as contracts from "../../index.ts";
import {
  ACTIVITY_DIFF_VERBS,
  AcceptInvitationRequest,
  CreateInvitationRequest,
  ERROR_STATUS,
  ErrorCode,
  JOB_NAMES,
  parseActivityDiff,
  parseJobPayload,
} from "../../index.ts";

const TEAM = "01950000-0000-7000-8000-000000000021";
const teamIds = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `01950000-0000-7000-8000-${String(i + 100).padStart(12, "0")}`);

describe("CreateInvitationRequest", () => {
  it.each<[string, unknown, boolean]>([
    ["email + strict + member", { email: "a@example.com", role: "member", mode: "strict" }, true],
    ["email + any + admin", { email: "a@example.com", role: "admin", mode: "any" }, true],
    ["link-only member", { role: "member", mode: "any" }, true],
    ["strict without email", { role: "member", mode: "strict" }, false],
    ["role owner", { email: "a@example.com", role: "owner", mode: "strict" }, false],
    ["no email + admin", { role: "admin", mode: "any" }, false],
    ["bad email", { email: "nope", role: "member", mode: "strict" }, false],
    ["email over 254", { email: `${"a".repeat(250)}@example.com`, role: "member", mode: "strict" }, false],
    ["10 teams", { email: "a@example.com", role: "member", mode: "any", teamIds: teamIds(10) }, true],
    ["11 teams", { email: "a@example.com", role: "member", mode: "any", teamIds: teamIds(11) }, false],
    ["unknown key", { email: "a@example.com", role: "member", mode: "any", token: "x" }, false],
  ])("%s", (_name, body, ok) => {
    expect(CreateInvitationRequest.safeParse(body).success).toBe(ok);
  });
});

describe("AcceptInvitationRequest", () => {
  it.each<[string, unknown, boolean]>([
    ["19 chars", { token: "a".repeat(19) }, false],
    ["20 chars", { token: "a".repeat(20) }, true],
    ["128 chars", { token: "a".repeat(128) }, true],
    ["129 chars", { token: "a".repeat(129) }, false],
  ])("token %s", (_name, body, ok) => {
    expect(AcceptInvitationRequest.safeParse(body).success).toBe(ok);
  });
});

const M5_NAMES: ReadonlySet<string> = new Set([
  "AcceptInvitationRequest",
  "AcceptInvitationResponse",
  "AddTeamMemberRequest",
  "CreateInvitationRequest",
  "CreateInvitationResponse",
  "CreateTeamRequest",
  "CreateWorkspaceRequest",
  "CreateWorkspaceResponse",
  "Invitation",
  "InvitationId",
  "InvitationLinkResponse",
  "InvitationStatus",
  "InvitationStatusRead",
  "InviteMode",
  "InviteRole",
  "JoinTeamResponse",
  "JoinTeamStatus",
  "ListInvitationsResponse",
  "ListMembersResponse",
  "ListTeamJoinRequestsResponse",
  "ListTeamMembersResponse",
  "ListTeamsResponse",
  "Member",
  "PreviewInvitationRequest",
  "PreviewInvitationResponse",
  "SendInviteEmailV1",
  "TeamJoinRequest",
  "TeamListItem",
  "TeamMember",
  "TeamMemberResponse",
  "TeamResponse",
  "UpdateMemberRoleRequest",
  "UpdateMemberRoleResponse",
  "UpdateTeamMemberRoleRequest",
  "UpdateTeamRequest",
  "UpdateWorkspaceRequest",
  "UpdateWorkspaceResponse",
  "InvitationAcceptedDiffV1",
  "InvitationCreatedDiffV1",
  "InvitationRevokedDiffV1",
  "MemberRemovedDiffV1",
  "MemberRoleChangedDiffV1",
  "TeamChangedDiffV1",
  "TeamMemberDiffV1",
  "TeamMemberRoleChangedDiffV1",
  "TeamUserDiffV1",
  "WorkspaceChangedDiffV1",
]);

const M5_SCHEMAS: Array<[string, z.ZodType]> = [];
for (const [name, value] of Object.entries(contracts)) {
  if (value instanceof z.ZodType && M5_NAMES.has(name)) M5_SCHEMAS.push([name, value]);
}

describe("members schemas", () => {
  it("exports every members schema", () => {
    expect(M5_SCHEMAS.map(([name]) => name).sort()).toEqual([...M5_NAMES].sort());
  });

  it.each(M5_SCHEMAS)("%s has a registry id and its examples parse", (name, schema) => {
    expect(z.globalRegistry.get(schema)?.id, name).toEqual(expect.any(String));
    const examples = z.globalRegistry.get(schema)?.examples;
    // Enums and ids carry no example; every object schema must.
    if (schema instanceof z.ZodObject) expect(examples, `${name} needs an example`).toBeDefined();
    for (const example of Array.isArray(examples) ? examples : []) expect(schema.safeParse(example).success, `${name} example`).toBe(true);
  });
});

describe("members error codes", () => {
  const NEW_CODES = [
    ["INVITE_INVALID", 404],
    ["INVITE_EXPIRED", 410],
    ["INVITE_USED", 410],
    ["INVITE_REVOKED", 410],
    ["INVITE_EMAIL_MISMATCH", 403],
    ["ROLE_NOT_ALLOWED", 403],
    ["LAST_OWNER", 409],
  ] as const;

  it.each(NEW_CODES)("%s is a known code with status %i", (code, status) => {
    expect(ErrorCode.options).toContain(code);
    expect(ERROR_STATUS[code]).toBe(status);
  });

  it("every known code has a status", () => {
    for (const code of ErrorCode.options) expect(ERROR_STATUS[code]).toEqual(expect.any(Number));
  });
});

describe("send-invite-email job", () => {
  it("is registered and its fixture parses", () => {
    expect(JOB_NAMES).toContain("send-invite-email");
    for (const doc of sendInviteEmailV1) expect(parseJobPayload("send-invite-email", doc)).toEqual(doc);
  });

  it("carries no token", () => {
    expect(parseJobPayload("send-invite-email", { v: 1, invitationId: TEAM, token: "t" })).toEqual({ v: 1, invitationId: TEAM });
  });
});

const DIFF_FIXTURES: [string, unknown[]][] = [
  ["workspace.created", diff0],
  ["workspace.updated", diff1],
  ["invitation.created", diff2],
  ["invitation.revoked", diff3],
  ["invitation.accepted", diff4],
  ["member.role_changed", diff5],
  ["member.removed", diff6],
  ["member.left", diff7],
  ["team.created", diff8],
  ["team.updated", diff9],
  ["team.member_added", diff10],
  ["team.member_removed", diff11],
  ["team.member_left", diff12],
  ["team.member_role_changed", diff13],
  ["team.joined", diff14],
  ["team.join_requested", diff15],
  ["team.request_approved", diff16],
  ["team.request_denied", diff17],
  ["workspace.deleted", diff18],
  ["team.deleted", diff19],
  ["invitation.declined", diff20],
  ["comment.created", diffCommentCreated],
];

describe("activity-diff fixtures", () => {
  it("has one fixture per verb", () => {
    expect(DIFF_FIXTURES.map(([verb]) => verb).sort()).toEqual([...ACTIVITY_DIFF_VERBS].sort());
  });

  it.each(DIFF_FIXTURES)("%s v1 parses", (verb, docs) => {
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) expect(parseActivityDiff(verb, doc)).toEqual(doc);
  });

  it.each(DIFF_FIXTURES)("%s rejects token, nonce and email keys", (verb, docs) => {
    for (const extra of ["token", "nonce", "email"]) {
      expect(() => parseActivityDiff(verb, { ...(docs[0] as object), [extra]: "x" })).toThrow();
    }
  });

  it("rejects an unknown verb", () => {
    expect(() => parseActivityDiff("page.restored", { v: 1 })).toThrow(TypeError);
  });
});
