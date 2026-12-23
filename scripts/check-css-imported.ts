// Fails when an apps/web/src/**/*.css file is never imported (a style file nobody loads is dead UI).
// Run: node scripts/check-css-imported.ts
import fs from "node:fs";
import path from "node:path";

const ROOT = "apps/web/src";
// tokens-dark.css is pulled in by tokens.css via @import; the check follows that anyway.
const IMPORT_RE = /(?:import\s+(?:[^"']*?from\s+)?|@import\s+(?:url\()?\s*)["']([^"']+\.css)["']/g;

function main(): number {
  const all = fs.globSync(`${ROOT}/**/*.{ts,tsx,css}`).filter((f) => !/(^|\/)node_modules\//.test(f));
  const cssFiles = new Set(all.filter((f) => f.endsWith(".css")).map((f) => path.resolve(f)));
  const imported = new Set<string>();
  for (const file of all) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[1];
      if (spec === undefined || !spec.startsWith(".")) continue;
      imported.add(path.resolve(path.dirname(file), spec));
    }
  }
  const orphans = [...cssFiles].filter((f) => !imported.has(f)).map((f) => path.relative(process.cwd(), f)).sort();
  if (orphans.length > 0) {
    console.error("CSS files never imported by any .ts/.tsx/.css file:");
    for (const orphan of orphans) console.error(`  ${orphan}`);
    return 1;
  }
  console.log(`css-imported ok (${cssFiles.size} files)`);
  return 0;
}

process.exitCode = main();
