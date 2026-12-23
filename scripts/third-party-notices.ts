// Writes the licence texts of every production dependency, for the Docker image (the bundles drop most notices).
// Run: node scripts/third-party-notices.ts <output file>
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { packageNotice } from "./package-notice.ts";

const HEADER = `Qotion includes the third-party packages below, each under its own licence.
sharp's libvips is used unmodified as a shared library under the LGPL-3.0-or-later; it can be replaced, and its source
is at https://github.com/lovell/sharp-libvips and https://github.com/libvips/libvips. The LGPL and GPL texts are in
this image at /usr/share/common-licenses/LGPL-3 and /usr/share/common-licenses/GPL-3. MPL-2.0 packages are used
unmodified; their source is at the address shown with each.
`;

/** Every install folder in the output of `pnpm licenses list`. */
function folders(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(folders);
  if (typeof value !== "object" || value === null) return [];
  const paths: unknown = Reflect.get(value, "paths");
  if (Array.isArray(paths)) return paths.filter((path): path is string => typeof path === "string");
  return Object.values(value).flatMap(folders);
}

const out = process.argv[2];
if (out === undefined) throw new Error("usage: third-party-notices.ts <output file>");
const listed: unknown = JSON.parse(execFileSync("pnpm", ["-r", "licenses", "list", "--json", "--prod"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const notices = [...new Set(folders(listed).map(packageNotice))].sort();
if (notices.length < 50) throw new Error(`only ${notices.length} packages found: is the install complete?`);
// The editor package ships the Inter font without its licence.
const inter = readFileSync(new URL("licenses/inter-OFL.txt", import.meta.url), "utf8");
writeFileSync(out, `${HEADER}\n${notices.join("\n")}\n${"-".repeat(80)}\nInter font (OFL-1.1)\nhttps://github.com/rsms/inter\n\n${inter}`);
console.log(`third-party notices: ${notices.length} packages`);
