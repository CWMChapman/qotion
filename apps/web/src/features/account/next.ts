import { SafeNextPath } from "@tn/core/contracts";
import { navigate } from "../../common/routing/index.ts";

const WORKSPACE_URL_RE = /^\/u\/[^/]+\/w\/([^/?#]+)(.*)$/;
const OAUTH_AUTHORIZE_PATH = "/api/auth/oauth2/authorize";

/** Validates a redirect target as a safe same-origin relative path, falling back to `"/"`. */
export function safeNext(raw: string | null | undefined): SafeNextPath {
  const parsed = SafeNextPath.safeParse(raw);
  return parsed.success ? parsed.data : "/";
}

/**
 * Builds the Better Auth OAuth authorize resume path when `/sign-in` was opened with an OAuth
 * authorize query (`client_id`, `code_challenge`, `sig`), keeping the query string byte-identical.
 */
export function oauthResumePath(search: string): string | null {
  if (search.length === 0) return null;
  const params = new URLSearchParams(search);
  const clientId = params.get("client_id");
  const codeChallenge = params.get("code_challenge");
  const sig = params.get("sig");
  if (!clientId || !codeChallenge || !sig) return null;
  const qs = search.startsWith("?") ? search : `?${search}`;
  return `${OAUTH_AUTHORIZE_PATH}${qs}`;
}

/**
 * Navigates after sign-in: `/api/` paths (such as OAuth authorize resume) use a full-page
 * `window.location.assign`, while app paths use the SPA router. Unsafe targets fall back to `"/"`.
 */
export function navigateAfterSignIn(path: string): void {
  const target = safeNext(path);
  if (target.startsWith("/api/")) {
    window.location.assign(target);
    return;
  }
  navigate(target, { replace: true });
}

export interface LandingInput {
  next: string | null | undefined;
  created: boolean;
  accountIndex: number;
  personalSlug: string;
  landingSlug?: string;
}

/**
 * Computes the post-sign-in landing path per CUJ-1 (O-11):
 * - `/` (or unsafe/empty) -> `/u/<accountIndex>/w/<landingSlug ?? personalSlug>`
 * - `/u/:n/w/:slug<rest>` with `created: true` -> `/u/<accountIndex>/w/<personalSlug><rest>`
 * - `/u/:n/w/:slug<rest>` with `created: false` -> `/u/<accountIndex>/w/:slug<rest>`
 * - any other safe path -> unchanged
 */
export function landingAfterSignIn(input: LandingInput): string {
  const safe = safeNext(input.next);
  if (safe === "/") {
    return `/u/${input.accountIndex}/w/${input.landingSlug ?? input.personalSlug}`;
  }
  const match = WORKSPACE_URL_RE.exec(safe);
  if (match !== null && match[1] !== undefined && match[2] !== undefined) {
    const slug = input.created ? input.personalSlug : match[1];
    return `/u/${input.accountIndex}/w/${slug}${match[2]}`;
  }
  return safe;
}
