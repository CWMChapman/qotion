// Licence fitness function (team-notes-coding §4). Exit 1 lists every offending package.
// Run: node scripts/check-licenses.ts
import { execFileSync } from "node:child_process";

type Scope = "prod" | "dev";
type LicensedPackage = { name: string; versions: string[]; license: string; scope: Scope };
type LicenseException = { name: string | RegExp; license: string; scope: Scope; reason: string };

const ALLOWED = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "MPL-2.0"]);
const BLUEOAK = "BlueOak-1.0.0 is a permissive, OSI-approved licence (no copyleft)";

// Matched by exact name + licence + scope. Add one only with a reason.
const EXCEPTIONS: LicenseException[] = [
  ...["glob", "path-scurry", "lru-cache", "minimatch", "minipass", "@isaacs/nonrecursive-glob-match"].map(
    (name): LicenseException => ({ name, license: "BlueOak-1.0.0", scope: "prod", reason: `${BLUEOAK}; via @fastify/static` }),
  ),
  ...["@isaacs/nonrecursive-glob-match", "graceful-fs", "minimatch"].map(
    (name): LicenseException => ({ name, license: "BlueOak-1.0.0", scope: "dev", reason: `${BLUEOAK}; lint/build tooling` }),
  ),
  ...["@csstools/css-syntax-patches-for-csstree", "@csstools/selector-resolve-nested", "@csstools/selector-specificity"].map(
    (name): LicenseException => ({ name, license: "MIT-0", scope: "dev", reason: "MIT without attribution; stylelint dependency" }),
  ),
  { name: "nodemailer", license: "MIT-0", scope: "prod", reason: "MIT without attribution (permissive, no copyleft); SMTP mailer behind infra/mail" },
  // prod: BlockNote server-util pulls jsdom (CSS parsing); permissive, no copyleft.
  ...["@csstools/color-helpers", "@csstools/css-syntax-patches-for-csstree"].map(
    (name): LicenseException => ({ name, license: "MIT-0", scope: "prod", reason: "MIT without attribution; jsdom via @blocknote/server-util" }),
  ),
  { name: "@csstools/color-helpers", license: "MIT-0", scope: "dev", reason: "MIT without attribution; jsdom (component tests)" },
  { name: "mdn-data", license: "CC0-1.0", scope: "prod", reason: "public-domain CSS data used by jsdom via @blocknote/server-util; no copyleft" },
  { name: "lru-cache", license: "BlueOak-1.0.0", scope: "dev", reason: `${BLUEOAK}; jsdom (component tests)` },
  {
    name: /^@img\/sharp-libvips-/,
    license: "LGPL-3.0-or-later",
    scope: "prod",
    reason: "sharp's prebuilt libvips, dynamically linked and unmodified; not bundled into our code",
  },
  {
    name: /^@img\/sharp-libvips-/,
    license: "LGPL-3.0-or-later",
    scope: "dev",
    reason: "sharp's prebuilt libvips, dynamically linked and unmodified; web dev dependency that renders PWA icons at build time, not shipped",
  },
  { name: "argparse", license: "PSF-2.0", scope: "dev", reason: "permissive Python licence; js-yaml dependency of lint tooling, not shipped" },
  { name: "caniuse-lite", license: "CC-BY-4.0", scope: "dev", reason: "browser-support data used at build time by tooling; not shipped" },
  { name: "mdn-data", license: "CC0-1.0", scope: "dev", reason: "public-domain CSS data used by stylelint (css-tree); not shipped" },
];

const BANNED_NAME = /^@blocknote\/xl-/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function readPackages(scope: Scope): LicensedPackage[] {
  const raw = execFileSync("pnpm", ["-r", "licenses", "list", "--json", `--${scope}`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) throw new Error(`unexpected pnpm licenses output (${scope})`);
  const packages: LicensedPackage[] = [];
  for (const [license, entries] of Object.entries(parsed)) {
    if (!Array.isArray(entries)) throw new Error(`unexpected entries for licence ${license}`);
    for (const entry of entries) {
      if (!isRecord(entry) || typeof entry.name !== "string" || !isStringArray(entry.versions)) {
        throw new Error(`unexpected package entry under licence ${license}`);
      }
      packages.push({ name: entry.name, versions: entry.versions, license, scope });
    }
  }
  return packages;
}

// SPDX expression: `A OR B` passes if any side passes, `A AND B` needs both; `X WITH exception` counts as X.
function tokenize(expression: string): string[] {
  return expression.replace(/\(/g, " ( ").replace(/\)/g, " ) ").split(/\s+/).filter((token) => token.length > 0);
}

function parseSpdx(tokens: string[], position: { at: number }): boolean {
  let result = parseAnd(tokens, position);
  while (tokens[position.at] === "OR") {
    position.at += 1;
    const right = parseAnd(tokens, position);
    result = result || right;
  }
  return result;
}

function parseAnd(tokens: string[], position: { at: number }): boolean {
  let result = parseTerm(tokens, position);
  while (tokens[position.at] === "AND") {
    position.at += 1;
    const right = parseTerm(tokens, position);
    result = result && right;
  }
  return result;
}

function parseTerm(tokens: string[], position: { at: number }): boolean {
  const token = tokens[position.at];
  position.at += 1;
  if (token === "(") {
    const inner = parseSpdx(tokens, position);
    position.at += 1; // closing ")"
    return inner;
  }
  if (tokens[position.at] === "WITH") position.at += 2;
  return token !== undefined && ALLOWED.has(token);
}

export function isAllowedLicense(expression: string): boolean {
  const tokens = tokenize(expression);
  const position = { at: 0 };
  const allowed = parseSpdx(tokens, position);
  return allowed && position.at === tokens.length;
}

function offence(pkg: LicensedPackage): string | null {
  const label = `${pkg.name}@${pkg.versions.join(",")} (${pkg.scope}): ${pkg.license}`;
  if (BANNED_NAME.test(pkg.name)) return `${label} — @blocknote/xl-* is GPL and banned`;
  if (isAllowedLicense(pkg.license)) return null;
  const excepted = EXCEPTIONS.some(
    (ex) => (typeof ex.name === "string" ? ex.name === pkg.name : ex.name.test(pkg.name)) && ex.license === pkg.license && ex.scope === pkg.scope,
  );
  return excepted ? null : `${label} — not on the allowlist and no exception`;
}

function main(): number {
  const packages = [...readPackages("prod"), ...readPackages("dev")];
  const offences = packages.map(offence).filter((line): line is string => line !== null);
  if (offences.length > 0) {
    console.error("Licence check failed:");
    for (const line of offences) console.error(`  ${line}`);
    return 1;
  }
  console.log(`licenses ok (${packages.length} packages, ${EXCEPTIONS.length} exceptions)`);
  return 0;
}

process.exitCode = main();
