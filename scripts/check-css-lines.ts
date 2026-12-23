// CSS size fitness function (team-notes-coding §6: CSS soft 200, hard 350). ESLint cannot see CSS.
// Run: node scripts/check-css-lines.ts
import fs from "node:fs";

const SOFT_LIMIT = 200;
const HARD_LIMIT = 350;
const PATTERNS = ["apps/**/*.css", "packages/**/*.css"];
const EXCLUDED_DIR = /(^|\/)(node_modules|dist)\//;

function countLines(file: string): number {
  const text = fs.readFileSync(file, "utf8");
  if (text.length === 0) return 0;
  const lines = text.split("\n");
  return text.endsWith("\n") ? lines.length - 1 : lines.length;
}

function main(): number {
  const files = fs.globSync(PATTERNS).filter((file) => !EXCLUDED_DIR.test(file)).sort();
  const tooLong: string[] = [];
  for (const file of files) {
    const lines = countLines(file);
    if (lines > HARD_LIMIT) tooLong.push(`${file}:${lines}`);
    else if (lines > SOFT_LIMIT) console.warn(`warning: ${file}:${lines} is over ${SOFT_LIMIT} lines — plan a split`);
  }
  if (tooLong.length > 0) {
    console.error(`CSS files over ${HARD_LIMIT} lines (split before merge):`);
    for (const entry of tooLong) console.error(`  ${entry}`);
    return 1;
  }
  console.log(`css-lines ok (${files.length} files)`);
  return 0;
}

process.exitCode = main();
