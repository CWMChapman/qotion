import { z } from "zod";

export const WorkspaceRole = z.enum(["owner", "admin", "member"]).meta({ id: "WorkspaceRole" });
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;

export const TeamVisibility = z.enum(["open", "closed", "private"]).meta({ id: "TeamVisibility" });
export type TeamVisibility = z.infer<typeof TeamVisibility>;

export const TeamKind = z.enum(["team", "personal"]).meta({ id: "TeamKind" });
export type TeamKind = z.infer<typeof TeamKind>;

export const TeamRole = z.enum(["owner", "member"]).meta({ id: "TeamRole" });
export type TeamRole = z.infer<typeof TeamRole>;

export const ActorKind = z.enum(["user", "agent"]).meta({ id: "ActorKind" });
export type ActorKind = z.infer<typeof ActorKind>;

export const TokenScope = z.enum(["read", "read_write"]).meta({ id: "TokenScope" });
export type TokenScope = z.infer<typeof TokenScope>;
