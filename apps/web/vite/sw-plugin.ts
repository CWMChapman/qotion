import type { Plugin } from "vite";

function extractFileName(key: string, entry: unknown): string {
  if (typeof entry === "object" && entry !== null && "fileName" in entry && typeof entry.fileName === "string") {
    return entry.fileName;
  }
  return key;
}

function normalizePrecachePath(raw: string): string | null {
  const trimmed = raw.trim().replace(/^\/+/, "");
  if (trimmed.length === 0) return null;
  if (trimmed === "sw.js" || trimmed.endsWith(".map")) return null;
  return `/${trimmed}`;
}

/** Builds a sorted, deduplicated precache URL list from a Vite/Rollup bundle manifest. */
export function buildPrecacheList(manifest: Record<string, unknown>): string[] {
  const urls = new Set<string>(["/index.html"]);
  for (const [key, entry] of Object.entries(manifest)) {
    const fileName = extractFileName(key, entry);
    const normalized = normalizePrecachePath(fileName);
    if (normalized !== null && normalized !== "/") {
      urls.add(normalized);
    }
  }
  return [...urls].sort();
}

function isChunkEntry(entry: unknown): entry is { type: "chunk"; code: string } {
  return (
    typeof entry === "object" &&
    entry !== null &&
    "type" in entry &&
    entry.type === "chunk" &&
    "code" in entry &&
    typeof entry.code === "string"
  );
}

/** Vite plugin that serves `/sw.js` in dev and emits + injects `self.__TN_PRECACHE` in build. */
export function swPlugin(): Plugin {
  let isBuild = false;
  const swEntryId = new URL("../src/app/sw/sw.ts", import.meta.url).pathname;

  return {
    name: "tn-sw",
    configResolved(config) {
      isBuild = config.command === "build";
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?")[0];
        if (pathname !== "/sw.js") {
          next();
          return;
        }
        void server
          .transformRequest("/src/app/sw/sw.ts")
          .then((result) => {
            if (!result) {
              res.statusCode = 404;
              res.end();
              return;
            }
            res.setHeader("Content-Type", "application/javascript; charset=utf-8");
            res.setHeader("Service-Worker-Allowed", "/");
            res.setHeader("Cache-Control", "no-store");
            res.end(result.code);
          })
          .catch(next);
      });
    },
    buildStart() {
      if (!isBuild) return;
      this.emitFile({ type: "chunk", id: swEntryId, fileName: "sw.js" });
    },
    generateBundle(_options, bundle) {
      const swEntry = bundle["sw.js"];
      if (!isChunkEntry(swEntry)) return;
      const precache = buildPrecacheList(bundle);
      swEntry.code = `self.__TN_PRECACHE=${JSON.stringify(precache)};\n${swEntry.code}`;
    },
  };
}
