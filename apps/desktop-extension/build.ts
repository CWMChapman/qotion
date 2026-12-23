// Builds the Claude Desktop extension (qotion.mcpb) into the web app's public downloads, so every Qotion server
// serves it. The extension runs mcp-remote, bundled into one file, with Claude Desktop's own Node.js: people need
// no Node.js install and no terminal. Run with: pnpm --filter @tn/desktop-extension bundle
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import esbuild from "esbuild";
import { packageNotice } from "../../scripts/package-notice.ts";
import { zip } from "./zip.ts";

const HERE = import.meta.dirname;
const OUT = join(HERE, "../web/public/downloads/qotion.mcpb");

/** The licence texts of the packages that ended up in the bundle. */
function notices(inputs: readonly string[]): Buffer {
  const folders = inputs.flatMap((path) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(path)?.[0] ?? []);
  return Buffer.from([...new Set(folders)].map((folder) => packageNotice(resolve(folder))).sort().join("\n"));
}

async function bundleServer(): Promise<{ code: Buffer; notices: Buffer }> {
  const result = await esbuild.build({
    entryPoints: [join(HERE, "server.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node18",
    write: false,
    metafile: true,
    minify: true,
    legalComments: "inline",
    // Bundled CommonJS dependencies (express) call require(); give the ES module one.
    banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  });
  const [file] = result.outputFiles;
  if (file === undefined) throw new Error("esbuild produced no output");
  return { code: Buffer.from(file.contents), notices: notices(Object.keys(result.metafile.inputs)) };
}

/** manifest.json plus the version from package.json: bump that when the extension changes, so installs update. */
function manifest(): Buffer {
  const raw: unknown = JSON.parse(readFileSync(join(HERE, "manifest.json"), "utf8"));
  const pkg: unknown = JSON.parse(readFileSync(join(HERE, "package.json"), "utf8"));
  if (typeof raw !== "object" || raw === null || typeof pkg !== "object" || pkg === null) throw new Error("bad manifest");
  return Buffer.from(`${JSON.stringify({ ...raw, version: Reflect.get(pkg, "version") }, null, 2)}\n`);
}

const server = await bundleServer();
const archive = zip([
  { name: "manifest.json", data: manifest() },
  { name: "icon.png", data: readFileSync(join(HERE, "../web/public/icons/icon-512.png")) },
  { name: "server/index.mjs", data: server.code },
  { name: "LICENSE", data: readFileSync(join(HERE, "../../LICENSE")) },
  { name: "THIRD_PARTY_NOTICES.txt", data: server.notices },
]);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, archive);
console.log(`qotion.mcpb: ${Math.round(archive.length / 1024)} KB`);
