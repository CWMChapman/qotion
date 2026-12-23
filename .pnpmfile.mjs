// JS, not TS: pnpm loads only .pnpmfile.cjs/.mjs (team-notes-coding §7 exception).
// Why: TS 7 has no classic JS API; typescript-eslint and dependency-cruiser need one. pnpm resolves
// their `typescript` peer from the workspace root (7.0.2, which must not change), and
// overrides/packageExtensions cannot redirect a peer. So these packages get their own TS 5.9.3.
const TS_API_CONSUMERS = new Set(["typescript-eslint", "ts-api-utils", "dependency-cruiser"]);
const TS_API_VERSION = "5.9.3";

function needsTsApi(name) {
  return TS_API_CONSUMERS.has(name) || name.startsWith("@typescript-eslint/");
}

export const hooks = {
  readPackage(pkg) {
    if (!needsTsApi(pkg.name)) return pkg;
    if (pkg.peerDependencies) delete pkg.peerDependencies.typescript;
    if (pkg.peerDependenciesMeta) delete pkg.peerDependenciesMeta.typescript;
    pkg.dependencies = { ...pkg.dependencies, typescript: TS_API_VERSION };
    return pkg;
  },
};
