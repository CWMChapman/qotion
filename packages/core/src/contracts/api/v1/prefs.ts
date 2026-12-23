import { z } from "zod";
import { WorkspaceId } from "../../ids.ts";
import { DEFAULT_THEME, parseThemePrefs, ThemePrefs } from "../../stored/theme.ts";

const EXAMPLE_WORKSPACE_ID = "01950000-0000-7000-8000-000000000010";

export const PrefsResponse = z
  .object({
    theme: ThemePrefs,
    version: z.number().int().min(0),
  })
  .meta({
    id: "PrefsResponse",
    description: "Current user preferences and optimistic concurrency version",
    examples: [{ theme: DEFAULT_THEME, version: 0 }],
  });
export type PrefsResponse = z.infer<typeof PrefsResponse>;

/**
 * Client-side reader of a prefs answer (SKILL §5 "readers tolerant"): a newer server may store a mode,
 * accent or level this build does not know, and each bad field falls back to its default instead of
 * failing the whole parse. The strict `PrefsResponse` stays the server's serialization (OpenAPI) shape.
 */
export const PrefsResponseRead = z
  .object({
    theme: z.unknown().transform((raw) => parseThemePrefs(raw)),
    version: z.number().int().min(0),
  })
  .meta({ id: "PrefsResponseRead", description: "Tolerant client-side reader of PrefsResponse" });
export type PrefsResponseRead = z.infer<typeof PrefsResponseRead>;

export const PutPrefsRequest = z
  .object({
    theme: ThemePrefs,
  })
  .meta({
    id: "PutPrefsRequest",
    description: "Request body to update user preferences",
    examples: [{ theme: DEFAULT_THEME }],
  });
export type PutPrefsRequest = z.infer<typeof PutPrefsRequest>;

export const PutLastWorkspaceRequest = z
  .object({
    workspaceId: WorkspaceId,
  })
  .meta({
    id: "PutLastWorkspaceRequest",
    description: "Request body to record the signed-in user's last-opened workspace",
    examples: [{ workspaceId: EXAMPLE_WORKSPACE_ID }],
  });
export type PutLastWorkspaceRequest = z.infer<typeof PutLastWorkspaceRequest>;

export const LastWorkspaceResponse = z
  .object({
    workspaceId: WorkspaceId,
  })
  .meta({
    id: "LastWorkspaceResponse",
    description: "Recorded last-opened workspace id for the signed-in user",
    examples: [{ workspaceId: EXAMPLE_WORKSPACE_ID }],
  });
export type LastWorkspaceResponse = z.infer<typeof LastWorkspaceResponse>;
