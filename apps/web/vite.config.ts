import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import pkg from "./package.json" with { type: "json" };
import { swPlugin } from "./vite/sw-plugin.ts";

const buildId = crypto.randomUUID().slice(0, 8);

// No server.port / cacheDir here: the Fastify server sets both per instance.
export default defineConfig({
  plugins: [react(), swPlugin()],
  define: {
    __TN_CLIENT_VERSION__: JSON.stringify(pkg.version),
    __TN_BUILD_ID__: JSON.stringify(buildId),
  },
  build: { outDir: "dist", chunkSizeWarningLimit: 1200 },
  test: { environment: "node", include: ["src/**/*.test.{ts,tsx}", "vite/**/*.test.ts"] },
});
