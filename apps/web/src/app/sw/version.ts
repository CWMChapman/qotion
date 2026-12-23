declare const __TN_CLIENT_VERSION__: string | undefined;
declare const __TN_BUILD_ID__: string | undefined;

export const CLIENT_VERSION: string =
  typeof __TN_CLIENT_VERSION__ !== "undefined" ? __TN_CLIENT_VERSION__ : "0.0.0";

export const BUILD_ID: string =
  typeof __TN_BUILD_ID__ !== "undefined" ? __TN_BUILD_ID__ : "dev";

interface SemverTuple {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

function parseSemver(raw: string): SemverTuple | null {
  const cleaned = raw.trim().replace(/^v/, "").split("-")[0] ?? "";
  const parts = cleaned.split(".");
  if (parts.length !== 3) return null;
  const major = Number(parts[0]);
  const minor = Number(parts[1]);
  const patch = Number(parts[2]);
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    return null;
  }
  if (major < 0 || minor < 0 || patch < 0) return null;
  return { major, minor, patch };
}

/** Returns true when `current` is strictly older than `minimum` (major.minor.patch). */
export function isVersionBelow(current: string, minimum: string): boolean {
  const cur = parseSemver(current);
  const min = parseSemver(minimum);
  if (!cur || !min) return false;
  if (cur.major !== min.major) return cur.major < min.major;
  if (cur.minor !== min.minor) return cur.minor < min.minor;
  return cur.patch < min.patch;
}
