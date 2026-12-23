// Checks that a release tag, package.json, deploy/compose.yaml and CHANGELOG.md name the same version.
// Usage: node scripts/check-release.ts v0.0.1 [--notes]   (--notes prints that version's changelog section)
import { readFileSync } from "node:fs";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const tag = process.argv[2] ?? "";
const version = tag.replace(/^v/, "");
if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`not a release tag: "${tag}" (expected v1.2.3)`);

for (const path of ["package.json", "apps/server/package.json", "apps/web/package.json", "packages/core/package.json"]) {
  if (!read(path).includes(`"version": "${version}"`)) throw new Error(`${path} is not at ${version}`);
}
const compose = read("deploy/compose.yaml").split("\n").map((line) => line.trim());
for (const line of [`image: ghcr.io/fastestdevalive/qotion:${version}`, `TN_VERSION: ${version}`]) {
  if (!compose.includes(line)) throw new Error(`deploy/compose.yaml is missing "${line}"`);
}
const section = read("CHANGELOG.md").split(/^## /m).find((part) => part.startsWith(`${version}\n`));
if (section === undefined) throw new Error(`CHANGELOG.md has no "## ${version}" section`);

console.log(process.argv.includes("--notes") ? section.slice(version.length).trim() : `${tag} is consistent`);
